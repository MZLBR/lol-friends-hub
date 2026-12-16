const DDRAGON = "https://ddragon.leagueoflegends.com/cdn/14.24.1";
const champImg = (name) => `${DDRAGON}/img/champion/${name}.png`;

let players = [];
let matches = [];
let challenges = [];
let rankHistory = [];
let currentFilter = "all";
let currentQueue = "all";
let selectedPuuid = null;
let profileQueue = "all";
let lpChartInstance = null;
let roundIndex = 0;
let streak = 0;

const QUEUE_LABELS = {
  420: "SoloQ",
  440: "Flex",
  450: "ARAM",
  400: "Draft",
  430: "Blind",
  490: "Quickplay",
  1700: "Arena"
};

const TIER_ORDER = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
const RANK_ORDER = { IV: 0, III: 1, II: 2, I: 3 };

const getQueueLabel = (id) => QUEUE_LABELS[id] || "Autre";
const formatDuration = (sec) => `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s`;
const formatDate = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function rankToScore(tier, rank, lp) {
  const tIdx = TIER_ORDER.indexOf((tier || "").toUpperCase());
  if (tIdx === -1) return 0;
  if (tIdx >= 7) return 7 * 400 + (lp || 0);
  return tIdx * 400 + (RANK_ORDER[rank] ?? 0) * 100 + (lp || 0);
}

function filterByQueue(list, queueKey) {
  if (queueKey === "all") return list;
  if (queueKey === "normal") return list.filter(m => [400, 430, 490].includes(m.queue_id));
  return list.filter(m => m.queue_id === Number(queueKey));
}

// Navigation onglets
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn, .tab-content").forEach(el => el.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

document.getElementById("back-to-hub").addEventListener("click", () => {
  document.querySelectorAll(".tab-btn, .tab-content").forEach(el => el.classList.remove("active"));
  document.querySelector('.tab-btn[data-tab="leaderboard"]').classList.add("active");
  document.getElementById("leaderboard").classList.add("active");
});

// Raccourci Ctrl+K
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    document.getElementById("player-search").focus();
  }
});

// Chargement depuis Supabase
async function loadData() {
  const [pRes, mRes, cRes, rRes] = await Promise.all([
    db.from("players").select("*").order("lp", { ascending: false }),
    db.from("matches").select("*").order("played_at", { ascending: false }).limit(200),
    db.from("challenges").select("*"),
    db.from("rank_history").select("*").order("recorded_at", { ascending: true })
  ]);

  if (pRes.error || mRes.error) {
    console.error("Erreur Supabase :", pRes.error || mRes.error);
    return;
  }

  players = pRes.data || [];
  const playerMap = Object.fromEntries(players.map(p => [p.puuid, p]));

  matches = (mRes.data || []).map(m => ({
    ...m,
    playerName: playerMap[m.puuid]?.riot_name || "Inconnu"
  }));

  challenges = cRes.data || [];
  rankHistory = rRes.data || [];

  const searchVal = document.getElementById("player-search").value.toLowerCase();
  renderSpotlights();
  renderLeaderboard(searchVal);
  renderMatches(searchVal);
  renderChallenges();
  loadRound();
  if (selectedPuuid) renderProfile();
}

// Helper rendu d'une ligne de match
function renderMatchRow(m) {
  const ratio = m.deaths === 0 ? "Perfect" : ((m.kills + m.assists) / m.deaths).toFixed(2);
  const kdaClass = ratio === "Perfect" || ratio >= 5 ? "kda-god" : ratio >= 3 ? "kda-good" : "muted";

  return `
    <div class="match-row ${m.win ? "win" : "loss"}">
      <div>
        <div class="match-result">${m.win ? "VICTOIRE" : "DÉFAITE"}</div>
        <div class="muted" style="font-size:0.75rem">${formatDate(m.played_at)}</div>
      </div>
      <div class="match-champ-info">
        <img class="champ-img-md" src="${champImg(m.champion_name)}" alt="${m.champion_name}">
        <div>
          <strong class="player-link" onclick="openProfile('${m.puuid}')">${m.playerName}</strong><span class="queue-tag">${getQueueLabel(m.queue_id)}</span>
          <div class="muted">${m.champion_name} · ${formatDuration(m.duration_sec)}</div>
        </div>
      </div>
      <div>
        <div class="kda-main mono">${m.kills} / <span class="kda-deaths">${m.deaths}</span> / ${m.assists}</div>
        <div class="kda-ratio mono ${kdaClass}">${ratio} KDA</div>
      </div>
      <div class="mono" style="font-size:0.85rem">
        <div>${m.cs_per_min} CS/min</div>
        <div class="muted">${m.damage_dealt.toLocaleString()} dmg</div>
      </div>
      <div class="mono muted" style="font-size:0.8rem">👁️ ${m.vision_score} vision</div>
    </div>
  `;
}

// MVP & Hall of Shame
function renderSpotlights() {
  const qMatches = filterByQueue(matches, currentQueue);
  const bestEl = document.getElementById("best-game-card");
  const worstEl = document.getElementById("worst-game-card");

  if (!qMatches.length) {
    bestEl.innerHTML = `<span class="muted">Aucune game dans cette file.</span>`;
    worstEl.innerHTML = `<span class="muted">Aucune game dans cette file.</span>`;
    return;
  }

  const kdaScore = (m) => (m.kills + m.assists) / Math.max(1, m.deaths);
  const mvp = [...qMatches].sort((a, b) => kdaScore(b) - kdaScore(a))[0];
  const shame = [...qMatches].sort((a, b) => b.deaths - a.deaths || kdaScore(a) - kdaScore(b))[0];

  bestEl.innerHTML = `
    <div class="spotlight-left">
      <img class="champ-img-lg" src="${champImg(mvp.champion_name)}" alt="${mvp.champion_name}">
      <div>
        <div class="spotlight-tag" style="color:var(--gold)">🏆 MVP de la semaine</div>
        <div><strong class="player-link" onclick="openProfile('${mvp.puuid}')">${mvp.playerName}</strong> <span class="muted">sur ${mvp.champion_name}</span></div>
        <div class="mono" style="font-size:0.85rem">${mvp.kills}/${mvp.deaths}/${mvp.assists} · ${mvp.cs_per_min} CS/m</div>
      </div>
    </div>
    <div class="mono muted" style="font-size:0.8rem">${mvp.damage_dealt.toLocaleString()} dmg</div>
  `;

  worstEl.innerHTML = `
    <div class="spotlight-left">
      <img class="champ-img-lg" src="${champImg(shame.champion_name)}" alt="${shame.champion_name}">
      <div>
        <div class="spotlight-tag" style="color:var(--loss)">💀 Hall of Shame</div>
        <div><strong class="player-link" onclick="openProfile('${shame.puuid}')">${shame.playerName}</strong> <span class="muted">sur ${shame.champion_name}</span></div>
        <div class="mono" style="font-size:0.85rem">${shame.kills}/${shame.deaths}/${shame.assists} · ${shame.damage_dealt.toLocaleString()} dmg</div>
      </div>
    </div>
    <div class="mono muted" style="font-size:0.8rem">${formatDuration(shame.duration_sec)}</div>
  `;
}

// Classement
function renderLeaderboard(filterText = "") {
  const qMatches = filterByQueue(matches, currentQueue);
  const filtered = players.filter(p => p.riot_name.toLowerCase().includes(filterText));

  document.getElementById("leaderboard-body").innerHTML = filtered.map((p, i) => {
    const pMatches = qMatches.filter(m => m.puuid === p.puuid);
    const wins = pMatches.filter(m => m.win).length;
    const losses = pMatches.length - wins;
    const wr = pMatches.length ? Math.round((wins / pMatches.length) * 100) : 0;
    const recentChamps = [...new Set(pMatches.map(m => m.champion_name))].slice(0, 3);

    return `
      <tr>
        <td class="rank-num mono ${i === 0 ? "rank-1" : ""}">#${i + 1}</td>
        <td><strong class="player-link" onclick="openProfile('${p.puuid}')">${p.riot_name}</strong> <span class="muted">#${p.riot_tag}</span></td>
        <td><span class="tier-badge">${p.tier} ${p.rank} <span class="mono muted">${p.lp} LP</span></span></td>
        <td>
          <div class="wr-wrapper">
            <div class="wr-bar"><div class="wr-fill" style="width:${wr}%"></div></div>
            <span class="wr-text mono" style="color:${wr >= 50 ? "var(--win)" : "var(--loss)"}">${wr}%</span>
            <span class="muted mono">${wins}W ${losses}L</span>
          </div>
        </td>
        <td>
          <div class="champ-icons-row">
            ${recentChamps.length
              ? recentChamps.map(c => `<img class="champ-img-sm" src="${champImg(c)}" title="${c}">`).join("")
              : `<span class="muted">—</span>`
            }
          </div>
        </td>
        <td class="text-right"><span class="pts-badge mono">${p.points} pts</span></td>
      </tr>
    `;
  }).join("");
}

// Feed global
function renderMatches(filterText = "") {
  const qMatches = filterByQueue(matches, currentQueue);
  const list = qMatches.filter(m => {
    if (currentFilter === "win" && !m.win) return false;
    if (currentFilter === "loss" && m.win) return false;
    if (filterText && !m.playerName.toLowerCase().includes(filterText) && !m.champion_name.toLowerCase().includes(filterText)) return false;
    return true;
  });

  document.getElementById("match-feed").innerHTML = list.length
    ? list.map(renderMatchRow).join("")
    : `<div class="card muted">Aucune partie trouvée pour ce filtre.</div>`;
}

// === VUE PROFIL JOUEUR ===
window.openProfile = (puuid) => {
  selectedPuuid = puuid;
  profileQueue = "all";
  document.querySelectorAll(".p-queue-btn").forEach(b => b.classList.toggle("active", b.dataset.queue === "all"));
  document.querySelectorAll(".tab-btn, .tab-content").forEach(el => el.classList.remove("active"));
  document.getElementById("profile").classList.add("active");
  renderProfile();
  window.scrollTo({ top: 0, behavior: "smooth" });
};

function renderProfile() {
  const player = players.find(p => p.puuid === selectedPuuid);
  if (!player) return;

  const allPlayerMatches = matches.filter(m => m.puuid === selectedPuuid);
  const qMatches = filterByQueue(allPlayerMatches, profileQueue);

  // Header
  document.getElementById("profile-header").innerHTML = `
    <div>
      <div class="profile-title">${player.riot_name} <span class="muted">#${player.riot_tag}</span></div>
      <div class="muted">${allPlayerMatches.length} games enregistrées · ${player.points} pts défis</div>
    </div>
    <div>
      <div class="muted" style="font-size:0.75rem;text-align:right">RANG SOLOQ</div>
      <div class="tier-badge" style="font-size:1rem;margin-top:0.2rem">${player.tier} ${player.rank} <span class="mono" style="color:var(--gold)">${player.lp} LP</span></div>
    </div>
  `;

  // Stats globales de la file sélectionnée
  const count = qMatches.length;
  const wins = qMatches.filter(m => m.win).length;
  const losses = count - wins;
  const wr = count ? Math.round((wins / count) * 100) : 0;
  const avgK = count ? (qMatches.reduce((s, m) => s + m.kills, 0) / count).toFixed(1) : 0;
  const avgD = count ? (qMatches.reduce((s, m) => s + m.deaths, 0) / count).toFixed(1) : 0;
  const avgA = count ? (qMatches.reduce((s, m) => s + m.assists, 0) / count).toFixed(1) : 0;
  const kdaRatio = count ? ((qMatches.reduce((s, m) => s + m.kills + m.assists, 0)) / Math.max(1, qMatches.reduce((s, m) => s + m.deaths, 0))).toFixed(2) : "0.00";
  const avgCs = count ? (qMatches.reduce((s, m) => s + m.cs_per_min, 0) / count).toFixed(1) : 0;
  const avgDmg = count ? Math.round(qMatches.reduce((s, m) => s + m.damage_dealt, 0) / count) : 0;
  const avgVis = count ? (qMatches.reduce((s, m) => s + m.vision_score, 0) / count).toFixed(1) : 0;

  document.getElementById("profile-stats").innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Winrate</div>
      <div class="stat-value mono" style="color:${wr >= 50 ? "var(--win)" : "var(--loss)"}">${wr}%</div>
      <div class="stat-sub mono">${wins}W - ${losses}L (${count} games)</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">KDA Moyen</div>
      <div class="stat-value mono" style="color:var(--gold)">${kdaRatio}</div>
      <div class="stat-sub mono">${avgK} / ${avgD} / ${avgA}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Farm moyen</div>
      <div class="stat-value mono">${avgCs}</div>
      <div class="stat-sub">CS / min</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Dégâts moyens</div>
      <div class="stat-value mono">${avgDmg.toLocaleString()}</div>
      <div class="stat-sub">aux champions</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Vision moyenne</div>
      <div class="stat-value mono">${avgVis}</div>
      <div class="stat-sub">score / game</div>
    </div>
  `;

  // Top Champions dans la file sélectionnée
  const byChamp = {};
  qMatches.forEach(m => {
    if (!byChamp[m.champion_name]) byChamp[m.champion_name] = { games: 0, wins: 0, k: 0, d: 0, a: 0 };
    const c = byChamp[m.champion_name];
    c.games++;
    if (m.win) c.wins++;
    c.k += m.kills; c.d += m.deaths; c.a += m.assists;
  });

  const sortedChamps = Object.entries(byChamp).sort((a, b) => b[1].games - a[1].games);
  document.getElementById("profile-champs").innerHTML = sortedChamps.length
    ? sortedChamps.map(([name, s]) => {
        const cWr = Math.round((s.wins / s.games) * 100);
        const cKda = ((s.k + s.a) / Math.max(1, s.d)).toFixed(2);
        return `
          <div class="champ-stat-row">
            <div class="match-champ-info">
              <img class="champ-img-sm" src="${champImg(name)}" alt="${name}">
              <div>
                <strong style="font-size:0.88rem">${name}</strong>
                <div class="muted" style="font-size:0.75rem">${s.games} game${s.games > 1 ? "s" : ""}</div>
              </div>
            </div>
            <div class="mono text-right" style="font-size:0.82rem">
              <div style="color:${cWr >= 50 ? "var(--win)" : "var(--loss)"};font-weight:700">${cWr}% WR</div>
              <div class="muted">${cKda} KDA</div>
            </div>
          </div>
        `;
      }).join("")
    : `<p class="muted">Aucune game dans cette file.</p>`;

  // Graphique de progression SoloQ
  renderLpChart(player);

  // Historique du joueur
  document.getElementById("profile-match-count").textContent = `${count} game${count > 1 ? "s" : ""}`;
  document.getElementById("profile-match-feed").innerHTML = count
    ? qMatches.map(renderMatchRow).join("")
    : `<div class="card muted">Aucune partie enregistrée dans cette file.</div>`;
}

function renderLpChart(player) {
  const snaps = rankHistory.filter(r => r.puuid === player.puuid);
  const hint = document.getElementById("chart-hint");
  const ctx = document.getElementById("lp-chart").getContext("2d");

  if (lpChartInstance) lpChartInstance.destroy();

  // Si un seul point ou aucun, on utilise quand même le rang actuel comme point de départ
  const points = snaps.length
    ? snaps
    : [{ tier: player.tier, rank: player.rank, lp: player.lp, recorded_at: player.updated_at || new Date().toISOString() }];

  hint.textContent = points.length < 2 ? "Lance une synchro après tes SoloQ pour tracer la courbe" : `${points.length} relevés`;

  const labels = points.map(p => new Date(p.recorded_at).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }));
  const values = points.map(p => rankToScore(p.tier, p.rank, p.lp));

  lpChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "SoloQ",
        data: values,
        borderColor: "#f5c451",
        backgroundColor: "rgba(245, 196, 81, 0.12)",
        borderWidth: 2.5,
        pointBackgroundColor: "#f5c451",
        pointRadius: 4,
        tension: 0.3,
        fill: true
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => {
              const snap = points[context.dataIndex];
              return `${snap.tier} ${snap.rank} · ${snap.lp} LP`;
            }
          }
        }
      },
      scales: {
        x: { grid: { color: "rgba(255,255,255,0.04)" }, ticks: { color: "#848da8" } },
        y: {
          grid: { color: "rgba(255,255,255,0.04)" },
          ticks: {
            color: "#848da8",
            callback: (val) => {
              const tIdx = Math.min(7, Math.floor(val / 400));
              const rem = val % 400;
              const div = ["IV", "III", "II", "I"][Math.floor(rem / 100)] || "";
              return `${TIER_ORDER[tIdx] || ""} ${tIdx < 7 ? div : ""}`;
            }
          }
        }
      }
    }
  });
}

// Filtres & Recherche
document.querySelectorAll(".filter-pill").forEach(pill => {
  pill.addEventListener("click", () => {
    document.querySelectorAll(".filter-pill").forEach(p => p.classList.remove("active"));
    pill.classList.add("active");
    currentFilter = pill.dataset.filter;
    renderMatches(document.getElementById("player-search").value.toLowerCase());
  });
});

document.querySelectorAll(".queue-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".queue-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    currentQueue = btn.dataset.queue;
    const searchVal = document.getElementById("player-search").value.toLowerCase();
    renderSpotlights();
    renderLeaderboard(searchVal);
    renderMatches(searchVal);
  });
});

document.querySelectorAll(".p-queue-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".p-queue-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    profileQueue = btn.dataset.queue;
    renderProfile();
  });
});

document.getElementById("player-search").addEventListener("input", (e) => {
  const val = e.target.value.toLowerCase();
  renderLeaderboard(val);
  renderMatches(val);
});

// Défis
function renderChallenges() {
  if (!challenges.length) {
    document.getElementById("challenges-list").innerHTML = `<p class="muted">Aucun défi configuré pour cette semaine.</p>`;
    return;
  }
  document.getElementById("challenges-list").innerHTML = challenges.map(c => `
    <div class="card challenge-card">
      <div>
        <div class="challenge-top">
          <h3>${c.title}</h3>
          <span class="pts-badge mono">+${c.reward_points} pts</span>
        </div>
        <p class="muted" style="margin-top:0.35rem">${c.description}</p>
      </div>
    </div>
  `).join("");
}

// Mini-jeu "Qui a fait cette game ?"
function loadRound() {
  if (!matches.length) return;
  const game = matches[roundIndex % matches.length];
  document.getElementById("minigame-feedback").textContent = "";
  document.getElementById("minigame-card").innerHTML = `
    <div class="match-champ-info">
      <img class="champ-img-lg" src="${champImg(game.champion_name)}">
      <div>
        <div style="font-weight:700">${game.champion_name} <span class="queue-tag">${getQueueLabel(game.queue_id)}</span> <span class="muted">(${game.win ? "Victoire" : "Défaite"} · ${formatDuration(game.duration_sec)})</span></div>
        <div class="mono" style="margin-top:0.2rem">${game.kills} / <span class="kda-deaths">${game.deaths}</span> / ${game.assists} · ${game.cs_per_min} CS/min · ${game.damage_dealt.toLocaleString()} dmg</div>
      </div>
    </div>
    <div class="mono muted">👁️ ${game.vision_score} vision</div>
  `;

  document.getElementById("minigame-choices").innerHTML = players.map(p => `
    <button class="choice-btn" onclick="checkAnswer('${p.riot_name}', '${game.playerName}')">${p.riot_name}</button>
  `).join("");
}

window.checkAnswer = (chosen, answer) => {
  const fb = document.getElementById("minigame-feedback");
  if (chosen === answer) {
    streak++;
    fb.textContent = `✅ Bien vu ! C'était bien ${answer}.`;
    fb.style.color = "var(--teal)";
  } else {
    streak = 0;
    fb.textContent = `❌ Raté ! C'était ${answer}.`;
    fb.style.color = "var(--loss)";
  }
  document.getElementById("streak-badge").textContent = `Série : ${streak} 🔥`;
};

document.getElementById("next-round-btn").addEventListener("click", () => {
  roundIndex++;
  loadRound();
});

document.getElementById("sync-btn").addEventListener("click", loadData);

// Lancement
loadData();