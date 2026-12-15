const DDRAGON = "https://ddragon.leagueoflegends.com/cdn/14.24.1";
const champImg = (name) => `${DDRAGON}/img/champion/${name}.png`;

let players = [];
let matches = [];
let challenges = [];
let currentFilter = "all";
let currentQueue = "all";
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

const getQueueLabel = (id) => QUEUE_LABELS[id] || "Autre";
const formatDuration = (sec) => `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s`;
const formatDate = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function getFilteredMatchesByQueue() {
  if (currentQueue === "all") return matches;
  if (currentQueue === "normal") return matches.filter(m => [400, 430, 490].includes(m.queue_id));
  return matches.filter(m => m.queue_id === Number(currentQueue));
}

// Navigation onglets
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn, .tab-content").forEach(el => el.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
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
  const [pRes, mRes, cRes] = await Promise.all([
    db.from("players").select("*").order("lp", { ascending: false }),
    db.from("matches").select("*").order("played_at", { ascending: false }).limit(50),
    db.from("challenges").select("*")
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

  const searchVal = document.getElementById("player-search").value.toLowerCase();
  renderSpotlights();
  renderLeaderboard(searchVal);
  renderMatches(searchVal);
  renderChallenges();
  loadRound();
}

// MVP & Hall of Shame (filtrés par file)
function renderSpotlights() {
  const qMatches = getFilteredMatchesByQueue();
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
        <div><strong>${mvp.playerName}</strong> <span class="muted">sur ${mvp.champion_name}</span></div>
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
        <div><strong>${shame.playerName}</strong> <span class="muted">sur ${shame.champion_name}</span></div>
        <div class="mono" style="font-size:0.85rem">${shame.kills}/${shame.deaths}/${shame.assists} · ${shame.damage_dealt.toLocaleString()} dmg</div>
      </div>
    </div>
    <div class="mono muted" style="font-size:0.8rem">${formatDuration(shame.duration_sec)}</div>
  `;
}

// Classement (winrate et champions filtrés par file)
function renderLeaderboard(filterText = "") {
  const qMatches = getFilteredMatchesByQueue();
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
        <td><strong>${p.riot_name}</strong> <span class="muted">#${p.riot_tag}</span></td>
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

// Feed de matchs (filtré par file + victoire/défaite + recherche)
function renderMatches(filterText = "") {
  const qMatches = getFilteredMatchesByQueue();
  const list = qMatches.filter(m => {
    if (currentFilter === "win" && !m.win) return false;
    if (currentFilter === "loss" && m.win) return false;
    if (filterText && !m.playerName.toLowerCase().includes(filterText) && !m.champion_name.toLowerCase().includes(filterText)) return false;
    return true;
  });

  if (!list.length) {
    document.getElementById("match-feed").innerHTML = `<div class="card muted">Aucune partie trouvée pour ce filtre.</div>`;
    return;
  }

  document.getElementById("match-feed").innerHTML = list.map(m => {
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
            <strong>${m.playerName}</strong><span class="queue-tag">${getQueueLabel(m.queue_id)}</span>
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
  }).join("");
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