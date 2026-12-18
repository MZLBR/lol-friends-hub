const DDRAGON = "https://ddragon.leagueoflegends.com/cdn/14.24.1";
const champImg = (name) => `${DDRAGON}/img/champion/${name}.png`;
const itemImg = (id) => `${DDRAGON}/img/item/${id}.png`;

const SPELL_FILES = {
  1: "SummonerBoost",
  3: "SummonerExhaust",
  4: "SummonerFlash",
  6: "SummonerHaste",
  7: "SummonerHeal",
  11: "SummonerSmite",
  12: "SummonerTeleport",
  13: "SummonerMana",
  14: "SummonerDot",
  21: "SummonerBarrier",
  32: "SummonerSnowball",
  39: "SummonerSnowball"
};
const spellImg = (id) => SPELL_FILES[id] ? `${DDRAGON}/img/spell/${SPELL_FILES[id]}.png` : "";

const ROLE_LABELS = {
  TOP: "TOP",
  JUNGLE: "JGL",
  MIDDLE: "MID",
  BOTTOM: "ADC",
  UTILITY: "SUP"
};

let players = [];
let matches = [];
let challenges = [];
let challengeCompletions = [];
let challengeQueue = 420; // 420 SoloQ | 450 ARAM | 1700 Arena
let minigameQueue = 420;  // 420 SoloQ | 450 ARAM | 1700 Arena
let rankHistory = [];
let currentFilter = "all";
let currentQueue = "all";
let selectedPuuid = null;
let externalPlayer = null;
let profileQueue = "all";
let profileMatches = [];
let profileVisibleCount = 20;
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
const formatDuration = (sec) => `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, "0")}s`;
const formatDate = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function renderItemsHtml(items = []) {
  const slots = Array.isArray(items) && items.length === 7 ? items : [0, 0, 0, 0, 0, 0, 0];
  return slots.map((id, idx) => {
    const isWard = idx === 6 ? " item-ward" : "";
    return id && id > 0
      ? `<img class="item-icon${isWard}" src="${itemImg(id)}" alt="Item ${id}" loading="lazy">`
      : `<div class="item-empty${isWard}"></div>`;
  }).join("");
}

function renderSpellsHtml(spells = [], cls = "spell-icon") {
  if (!Array.isArray(spells) || !spells.length) return "";
  return spells.map(id => {
    const src = spellImg(id);
    return src ? `<img class="${cls}" src="${src}" alt="Sort" loading="lazy">` : "";
  }).join("");
}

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
  const [pRes, mRes, cRes, compRes, rRes] = await Promise.all([
    db.from("players").select("*").order("lp", { ascending: false }),
    db.from("matches").select("*").order("played_at", { ascending: false }).limit(500),
    db.from("challenges").select("*").in("queue_id", [420, 450, 1700]),
    db.from("challenge_completions").select("*"),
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
  challengeCompletions = compRes.data || [];
  rankHistory = rRes.data || [];

  const searchVal = document.getElementById("player-search").value.toLowerCase();
  renderSpotlights();
  renderLeaderboard(searchVal);
  renderMatches(searchVal);
  renderChallenges();
  loadRound();
  loadHlRound();
  if (selectedPuuid && !externalPlayer) openProfile(selectedPuuid);
}

// Rendu d'une équipe dans le récap 5v5
function renderRecapTeam(teamList, durationMin, maxDmg, trackedPuuid, teamLabel) {
  if (!teamList.length) return "";
  const isWin = teamList[0].win;
  const totalK = teamList.reduce((s, p) => s + p.kills, 0);
  const totalD = teamList.reduce((s, p) => s + p.deaths, 0);
  const totalA = teamList.reduce((s, p) => s + p.assists, 0);
  const totalGold = (teamList.reduce((s, p) => s + p.gold, 0) / 1000).toFixed(1);

  return `
    <div>
      <div class="recap-team-header ${isWin ? "win" : "loss"}">
        <span>${isWin ? "VICTOIRE" : "DÉFAITE"} · ${teamLabel}</span>
        <span class="mono">${totalK} /${totalD} / ${totalA} ·${totalGold}k gold</span>
      </div>
      <table class="recap-table">
        <thead>
          <tr>
            <th>Champion / Joueur</th>
            <th>KDA</th>
            <th>Dégâts</th>
            <th>CS / Vision</th>
            <th>Stuff</th>
          </tr>
        </thead>
        <tbody>
          ${teamList.map(p => {
            const kda = p.deaths === 0 ? "Perfect" : ((p.kills + p.assists) / p.deaths).toFixed(2);
            const csMin = (p.cs / Math.max(1, durationMin)).toFixed(1);
            const dmgPct = Math.round((p.dmg / Math.max(1, maxDmg)) * 100);
            const roleTag = ROLE_LABELS[p.role] ? `<span class="role-badge">${ROLE_LABELS[p.role]}</span>` : "";

            return `
              <tr class="${p.puuid === trackedPuuid ? "is-me" : ""}">
                <td>
                  <div class="recap-champ-cell">
                    <div class="recap-champ-wrap">
                      <img class="recap-champ-img" src="${champImg(p.champion)}" alt="${p.champion}" loading="lazy">
                      <span class="recap-lvl mono">${p.level || ""}</span>
                    </div>
                    <div class="recap-spells">${renderSpellsHtml(p.spells, "")}</div>
                    <div>
                      <strong>${p.name}</strong>${roleTag}
                      <div class="muted" style="font-size:0.7rem">${p.champion}</div>
                    </div>
                  </div>
                </td>
                <td class="mono">
                  <div>${p.kills} / <span class="kda-deaths">${p.deaths}</span> / ${p.assists}</div>
                  <div class="muted" style="font-size:0.72rem">${kda} KDA</div>
                </td>
                <td class="mono">
                  <div class="dmg-bar-wrap">
                    <div>${p.dmg.toLocaleString()}</div>
                    <div class="dmg-bar-track"><div class="dmg-bar-fill" style="width:${dmgPct}%"></div></div>
                  </div>
                </td>
                <td class="mono">
                  <div>${p.cs} <span class="muted">(${csMin}/m)</span></div>
                  <div class="muted" style="font-size:0.72rem">👁️ ${p.vision} · ${(p.gold / 1000).toFixed(1)}k</div>
                </td>
                <td><div class="recap-items">${renderItemsHtml(p.items)}</div></td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

// Helper rendu d'une ligne de match + récap 5v5 déroulant
function renderMatchRow(m) {
  const ratio = m.deaths === 0 ? "Perfect" : ((m.kills + m.assists) / m.deaths).toFixed(2);
  const kdaClass = ratio === "Perfect" || ratio >= 5 ? "kda-god" : ratio >= 3 ? "kda-good" : "muted";
  const roleTag = ROLE_LABELS[m.role] ? `<span class="role-badge">${ROLE_LABELS[m.role]}</span>` : "";

  const recapList = Array.isArray(m.recap) ? m.recap : [];
  let recapHtml = `<div class="muted" style="font-size:0.82rem">Récap 5v5 non disponible pour cette ancienne game (lance <code>node api/sync.js</code> ou <code>node api/backfill.js</code>).</div>`;

  if (recapList.length) {
    const durationMin = m.duration_sec / 60;
    const maxDmg = Math.max(...recapList.map(p => p.dmg || 0), 1);
    const blueTeam = recapList.filter(p => p.teamId === 100);
    const redTeam = recapList.filter(p => p.teamId === 200);
    recapHtml =
      renderRecapTeam(blueTeam, durationMin, maxDmg, m.puuid, "Équipe Bleue") +
      renderRecapTeam(redTeam, durationMin, maxDmg, m.puuid, "Équipe Rouge");
  }

  return `
    <div class="match-wrapper">
      <div class="match-row ${m.win ? "win" : "loss"}" onclick="this.parentElement.classList.toggle('open')">
        <div>
          <div class="match-result">${m.win ? "VICTOIRE" : "DÉFAITE"}</div>
          <div class="muted" style="font-size:0.75rem">${formatDate(m.played_at)}</div>
        </div>
        <div class="match-champ-info">
          <img class="champ-img-md" src="${champImg(m.champion_name)}" alt="${m.champion_name}">
          <div class="spells-col">${renderSpellsHtml(m.spells)}</div>
          <div>
            <strong class="player-link" onclick="event.stopPropagation(); openProfile('${m.puuid}')">${m.playerName}</strong><span class="queue-tag">${getQueueLabel(m.queue_id)}</span>${roleTag}
            <div class="muted">${m.champion_name} ·${formatDuration(m.duration_sec)}</div>
          </div>
        </div>
        <div>
          <div class="kda-main mono">${m.kills} / <span class="kda-deaths">${m.deaths}</span> /${m.assists}</div>
          <div class="kda-ratio mono ${kdaClass}">${ratio} KDA</div>
        </div>
        <div class="mono" style="font-size:0.85rem">
          <div>${m.cs_per_min} CS/min</div>
          <div class="muted">${m.damage_dealt.toLocaleString()} dmg</div>
        </div>
        <div class="items-row">${renderItemsHtml(m.items)}</div>
        <div class="match-chevron">▼</div>
      </div>
      <div class="match-recap">${recapHtml}</div>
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
        <div class="mono" style="font-size:0.85rem">${mvp.kills}/${mvp.deaths}/${mvp.assists} ·${mvp.cs_per_min} CS/m</div>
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
        <div class="mono" style="font-size:0.85rem">${shame.kills}/${shame.deaths}/${shame.assists} ·${shame.damage_dealt.toLocaleString()} dmg</div>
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
        <td><span class="tier-badge">${p.tier}${p.rank} <span class="mono muted">${p.lp} LP</span></span></td>
        <td>
          <div class="wr-wrapper">
            <div class="wr-bar"><div class="wr-fill" style="width:${wr}%"></div></div>
            <span class="wr-text mono" style="color:${wr >= 50 ? "var(--win)" : "var(--loss)"}">${wr}%</span>
            <span class="muted mono">${wins}W${losses}L</span>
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
window.openProfile = async (puuid) => {
  externalPlayer = null;
  selectedPuuid = puuid;
  profileQueue = "all";
  profileVisibleCount = 20;
  document.querySelectorAll(".p-queue-btn").forEach(b => b.classList.toggle("active", b.dataset.queue === "all"));
  document.querySelectorAll(".tab-btn, .tab-content").forEach(el => el.classList.remove("active"));
  document.getElementById("profile").classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });

  const player = players.find(p => p.puuid === puuid);
  document.getElementById("profile-match-feed").innerHTML = `<div class="card muted">Chargement de l'historique complet...</div>`;

  const { data, error } = await db
    .from("matches")
    .select("*")
    .eq("puuid", puuid)
    .order("played_at", { ascending: false })
    .limit(1000);

  if (!error) {
    profileMatches = (data || []).map(m => ({
      ...m,
      playerName: player?.riot_name || "Inconnu"
    }));
  }

  renderProfile();
};

function renderProfile() {
  const player = externalPlayer || players.find(p => p.puuid === selectedPuuid);
  if (!player) return;

  const allPlayerMatches = profileMatches;
  const qMatches = filterByQueue(allPlayerMatches, profileQueue);

  const subInfo = player.isExternal
    ? `Recherche Riot en direct · ${allPlayerMatches.length} dernières games`
    : `${allPlayerMatches.length} games enregistrées · ${player.points} pts défis`;

  // Header
  document.getElementById("profile-header").innerHTML = `
    <div>
      <div class="profile-title">${player.riot_name} <span class="muted">#${player.riot_tag}</span></div>
      <div class="muted">${subInfo}</div>
    </div>
    <div>
      <div class="muted" style="font-size:0.75rem;text-align:right">RANG SOLOQ</div>
      <div class="tier-badge" style="font-size:1rem;margin-top:0.2rem">${player.tier}${player.rank} <span class="mono" style="color:var(--gold)">${player.lp} LP</span></div>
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
      <div class="stat-sub mono">${avgK} / ${avgD} /${avgA}</div>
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

  // Historique du joueur paginé (20 par 20)
  document.getElementById("profile-match-count").textContent = `${count} game${count > 1 ? "s" : ""}`;
  const visibleMatches = qMatches.slice(0, profileVisibleCount);
  const remaining = count - visibleMatches.length;

  document.getElementById("profile-match-feed").innerHTML = count
    ? visibleMatches.map(renderMatchRow).join("") +
      (remaining > 0
        ? `<button class="btn-outline" style="width:100%;margin-top:0.5rem;padding:0.75rem" onclick="loadMoreProfileMatches()">Charger plus (${remaining} restantes)</button>`
        : "")
    : `<div class="card muted">Aucune partie enregistrée dans cette file.</div>`;
}

window.loadMoreProfileMatches = () => {
  profileVisibleCount += 20;
  renderProfile();
};

function renderLpChart(player) {
  const snaps = rankHistory.filter(r => r.puuid === player.puuid);
  const hint = document.getElementById("chart-hint");
  const ctx = document.getElementById("lp-chart").getContext("2d");

  if (lpChartInstance) lpChartInstance.destroy();

  const points = snaps.length
    ? snaps
    : [{ tier: player.tier, rank: player.rank, lp: player.lp, recorded_at: player.updated_at || new Date().toISOString() }];

  hint.textContent = points.length < 2 ? "Lance une synchro après tes SoloQ pour tracer la courbe" : `${points.length} relevés`;  const labels = points.map(p => new Date(p.recorded_at).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })); const values = points.map(p => rankToScore(p.tier, p.rank, p.lp));  lpChartInstance = new Chart(ctx, { type: "line", data: { labels, datasets: [{ label: "SoloQ", data: values, borderColor: "#f5c451", backgroundColor: "rgba(245, 196, 81, 0.12)", borderWidth: 2.5, pointBackgroundColor: "#f5c451", pointRadius: 4, tension: 0.3, fill: true }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => { const snap = points[context.dataIndex]; return `${snap.tier} ${snap.rank} ·${snap.lp} LP`;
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
    profileVisibleCount = 20;
    renderProfile();
  });
});

document.getElementById("player-search").addEventListener("input", (e) => {
  const val = e.target.value.toLowerCase();
  renderLeaderboard(val);
  renderMatches(val);
});

async function searchExternalPlayer(name, tag) {
  externalPlayer = null;
  selectedPuuid = null;
  profileQueue = "all";
  profileVisibleCount = 20;

  document.querySelectorAll(".p-queue-btn").forEach(b => b.classList.toggle("active", b.dataset.queue === "all"));
  document.querySelectorAll(".tab-btn, .tab-content").forEach(el => el.classList.remove("active"));
  document.getElementById("profile").classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });

  document.getElementById("profile-header").innerHTML = `
    <div>
      <div class="profile-title">Recherche de ${name} <span class="muted">#${tag}</span>...</div>
      <div class="muted">Récupération du rang et des 10 dernières games sur Riot...</div>
    </div>
  `;
  document.getElementById("profile-stats").innerHTML = "";
  document.getElementById("profile-champs").innerHTML = "";
  document.getElementById("profile-match-feed").innerHTML = `<div class="card muted">Chargement en cours...</div>`;

  try {
    const res = await fetch(`/api/search?name=${encodeURIComponent(name)}&tag=${encodeURIComponent(tag)}`);
    const data = await res.json();

    if (!res.ok) {
      document.getElementById("profile-header").innerHTML = `<div class="muted" style="color:var(--loss)">❌ ${data.error || "Erreur lors de la recherche."}</div>`;
      document.getElementById("profile-match-feed").innerHTML = "";
      return;
    }

    externalPlayer = data.player;
    selectedPuuid = data.player.puuid;
    profileMatches = data.matches || [];
    renderProfile();
  } catch (err) {
    document.getElementById("profile-header").innerHTML = `
      <div class="muted" style="color:var(--loss)">
        ❌ Impossible de joindre <code>/api/search</code>. Lance <code>node server.js</code> dans le terminal et ouvre <code>http://localhost:3000</code>.
      </div>
    `;
    document.getElementById("profile-match-feed").innerHTML = "";
  }
}

document.getElementById("player-search").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const raw = e.target.value.trim();
  if (!raw.includes("#")) return;

  const [name, tag] = raw.split("#");
  if (!name || !tag) return;

  // Si le joueur est déjà dans le groupe, on ouvre directement sa fiche complète Supabase
  const existing = players.find(
    p => p.riot_name.toLowerCase() === name.trim().toLowerCase() && p.riot_tag.toLowerCase() === tag.trim().toLowerCase()
  );
  if (existing) {
    openProfile(existing.puuid);
  } else {
    searchExternalPlayer(name.trim(), tag.trim());
  }
});

// === DÉFIS PAR MODE (SoloQ / ARAM / Arena) ===
function renderChallenges() {
  const list = challenges.filter(c => c.queue_id === challengeQueue);
  if (!list.length) {
    document.getElementById("challenges-list").innerHTML = `<p class="muted">Aucun défi configuré pour ce mode.</p>`;
    return;
  }

  const playerMap = Object.fromEntries(players.map(p => [p.puuid, p.riot_name]));

  document.getElementById("challenges-list").innerHTML = list.map(c => {
    const doneBy = challengeCompletions
      .filter(cc => cc.challenge_id === c.id)
      .map(cc => playerMap[cc.puuid])
      .filter(Boolean);

    return `
      <div class="card challenge-card">
        <div>
          <div class="challenge-top">
            <h3>${c.title}</h3>
            <span class="pts-badge mono">+${c.reward_points} pts</span>
          </div>
          <p class="muted" style="margin-top:0.35rem">${c.description}</p>
        </div>
        <div class="done-chips">
          ${doneBy.length
            ? doneBy.map(name => `<span class="done-chip">✓ ${name}</span>`).join("")
            : `<span class="muted" style="font-size:0.75rem">Personne ne l'a encore validé cette semaine</span>`
          }
        </div>
      </div>
    `;
  }).join("");
}

document.querySelectorAll(".ch-mode-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".ch-mode-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    challengeQueue = Number(btn.dataset.queue);
    renderChallenges();
  });
});

// === MINI-JEUX (Filtrés SoloQ / ARAM / Arena) ===
function getMinigamePool() {
  return matches.filter(m => m.queue_id === minigameQueue && m.duration_sec >= 240);
}

// Mini-jeu 1 : "Qui a fait cette game ?"
function loadRound() {
  const pool = getMinigamePool();
  const card = document.getElementById("minigame-card");
  const choices = document.getElementById("minigame-choices");
  document.getElementById("minigame-feedback").textContent = "";

  if (!pool.length) {
    card.innerHTML = `<span class="muted">Aucune game enregistrée en ${getQueueLabel(minigameQueue)} pour l'instant.</span>`;
    choices.innerHTML = "";
    return;
  }

  const game = pool[roundIndex % pool.length];
  const extraStats = minigameQueue === 1700
    ? `${game.damage_dealt.toLocaleString()} dmg`
    : `${game.cs_per_min} CS/min · ${game.damage_dealt.toLocaleString()} dmg`;

  card.innerHTML = `
    <div class="match-champ-info">
      <img class="champ-img-lg" src="${champImg(game.champion_name)}">
      <div>
        <div style="font-weight:700">${game.champion_name} <span class="queue-tag">${getQueueLabel(game.queue_id)}</span> <span class="muted">(${game.win ? "Victoire" : "Défaite"} · ${formatDuration(game.duration_sec)})</span></div>
        <div class="mono" style="margin-top:0.2rem">${game.kills} / <span class="kda-deaths">${game.deaths}</span> / ${game.assists} ·${extraStats}</div>
      </div>
    </div>
    ${minigameQueue === 1700 ? "" : `<div class="mono muted">👁️ ${game.vision_score} vision</div>`}
  `;

  choices.innerHTML = players.map(p => `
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
    fb.textContent = `❌ Raté ! C'était ${answer}.`; fb.style.color = "var(--loss)"; } document.getElementById("streak-badge").textContent = `Série : ${streak} 🔥`;
};

document.getElementById("next-round-btn").addEventListener("click", () => {
  roundIndex++;
  loadRound();
});

// Mini-jeu 2 : Higher / Lower
const HL_METRICS = [
  { key: "damage_dealt", label: "💥 Dégâts aux champions", unit: "dégâts", format: (v) => v.toLocaleString("fr-FR") },
  { key: "cs_per_min", label: "🌾 Farm par minute", unit: "CS / min", format: (v) => v },
  { key: "vision_score", label: "👁️ Score de vision", unit: "pts de vision", format: (v) => v },
  { key: "kills", label: "⚔️ Nombre de kills", unit: "kills", format: (v) => v },
  { key: "deaths", label: "💀 Nombre de morts", unit: "morts", format: (v) => v }
];

let hlMode = "random";
let hlStreak = 0;
let hlBest = Number(localStorage.getItem("lolhub_hl_best") || 0);
let hlLeft = null;
let hlRight = null;
let hlMetric = HL_METRICS[0];
let hlAnswered = false;

function updateHlBadges() {
  document.getElementById("hl-streak").textContent = `Série : ${hlStreak} 🔥`; document.getElementById("hl-best").textContent = `Record : ${hlBest} 🏆`;
}

function pickRandomMatch(excludeMatchId = null) {
  const pool = getMinigamePool().filter(m => m.match_id !== excludeMatchId);
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

function renderHlCardHeader(m) {
  const resColor = m.win ? "var(--win)" : "var(--loss)";
  return `
    <div class="match-champ-info">
      <img class="champ-img-lg" src="${champImg(m.champion_name)}" alt="${m.champion_name}">
      <div>
        <div><strong>${m.playerName}</strong><span class="queue-tag">${getQueueLabel(m.queue_id)}</span></div>
        <div class="muted">${m.champion_name} · <span style="color:${resColor};font-weight:700">${m.win ? "Victoire" : "Défaite"}</span></div>
        <div class="muted" style="font-size:0.75rem">${formatDuration(m.duration_sec)} ·${formatDate(m.played_at)}</div>
      </div>
    </div>
  `;
}

function loadHlRound(keepRightAsLeft = false) {
  const pool = getMinigamePool();
  hlAnswered = false;
  updateHlBadges();

  if (pool.length < 2) {
    document.getElementById("hl-question").textContent = "";
    document.getElementById("hl-feedback").textContent = "";
    document.getElementById("hl-next-btn").style.display = "none";
    document.getElementById("hl-arena").innerHTML = `<div class="card muted" style="grid-column:1/-1">Il faut au moins 2 games en ${getQueueLabel(minigameQueue)} pour jouer.</div>`;
    return;
  }

  // En Arena (1700) et ARAM (450), on exclut Vision (et CS/min en Arena)
  const allowedMetrics = HL_METRICS.filter(m => {
    if (minigameQueue === 1700 && (m.key === "cs_per_min" || m.key === "vision_score")) return false;
    if (minigameQueue === 450 && m.key === "vision_score") return false;
    return true;
  });

  hlMetric = hlMode === "random"
    ? allowedMetrics[Math.floor(Math.random() * allowedMetrics.length)]
    : allowedMetrics.find(m => m.key === hlMode) || allowedMetrics[0];

  hlLeft = (keepRightAsLeft && hlMode !== "random" && hlRight && hlRight.queue_id === minigameQueue) ? hlRight : pickRandomMatch();
  hlRight = pickRandomMatch(hlLeft.match_id);

  document.getElementById("hl-question").textContent = `Stat comparée : ${hlMetric.label}`;
  document.getElementById("hl-feedback").textContent = "";
  document.getElementById("hl-next-btn").style.display = "none";

  document.getElementById("hl-arena").innerHTML = `
    <div class="hl-card">
      ${renderHlCardHeader(hlLeft)}
      <div class="hl-stat-box">
        <div class="hl-stat-num mono">${hlMetric.format(hlLeft[hlMetric.key])}</div>
        <div class="hl-stat-unit">${hlMetric.unit}</div>
      </div>
    </div>

    <div class="hl-vs mono">VS</div>

    <div class="hl-card" id="hl-right-card">
      ${renderHlCardHeader(hlRight)}
      <div class="hl-stat-box" id="hl-right-stat">
        <div class="hl-actions">
          <button class="hl-btn hl-btn-up" onclick="answerHl('higher')">▲ Plus haut</button>
          <button class="hl-btn hl-btn-down" onclick="answerHl('lower')">▼ Plus bas</button>
        </div>
      </div>
    </div>
  `;
}

window.answerHl = (guess) => {
  if (hlAnswered) return;
  hlAnswered = true;

  const valLeft = Number(hlLeft[hlMetric.key]);
  const valRight = Number(hlRight[hlMetric.key]);
  const isTie = valRight === valLeft;
  const isCorrect = isTie || (guess === "higher" ? valRight > valLeft : valRight < valLeft);

  const rightCard = document.getElementById("hl-right-card");
  const fb = document.getElementById("hl-feedback");

  document.getElementById("hl-right-stat").innerHTML = `
    <div class="hl-stat-num mono" style="color:${isCorrect ? "var(--teal)" : "var(--loss)"}">${hlMetric.format(valRight)}</div>
    <div class="hl-stat-unit">${hlMetric.unit}</div>
  `;

  if (isCorrect) {
    hlStreak++;
    if (hlStreak > hlBest) {
      hlBest = hlStreak;
      localStorage.setItem("lolhub_hl_best", String(hlBest));
    }
    rightCard.classList.add("hl-correct");
    fb.textContent = isTie ? "✅ Égalité parfaite ! Point accordé." : "✅ Bien joué !";
    fb.style.color = "var(--teal)";
  } else {
    hlStreak = 0;
    rightCard.classList.add("hl-wrong");
    fb.textContent = `❌ Raté ! C'était ${hlMetric.format(valRight)}${hlMetric.unit}.`;
    fb.style.color = "var(--loss)";
  }

  updateHlBadges();
  const nextBtn = document.getElementById("hl-next-btn");
  nextBtn.style.display = "inline-block";
  nextBtn.dataset.chain = isCorrect ? "1" : "0";
};

document.getElementById("hl-next-btn").addEventListener("click", (e) => {
  loadHlRound(e.currentTarget.dataset.chain === "1");
});

document.querySelectorAll(".hl-metric-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".hl-metric-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    hlMode = btn.dataset.metric;
    hlStreak = 0;
    loadHlRound(false);
  });
});

document.querySelectorAll(".mg-mode-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".mg-mode-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    minigameQueue = Number(btn.dataset.queue);
    roundIndex = 0;
    streak = 0;
    hlStreak = 0;
    document.getElementById("streak-badge").textContent = `Série : 0 🔥`;
    loadRound();
    loadHlRound(false);
  });
});

document.getElementById("sync-btn").addEventListener("click", loadData);

// Lancement
loadData();