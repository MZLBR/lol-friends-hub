require('dotenv').config({ path: '.env.local' });
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const RIOT_KEY = process.env.RIOT_API_KEY;
const headers = { 'X-Riot-Token': RIOT_KEY };

const CHALLENGE_RULES = {
  // SoloQ (420)
  cs_8: (m) => m.cs_per_min >= 8.0,
  zero_death_win: (m) => m.win && m.deaths === 0 && m.duration_sec >= 900,
  vision_40: (m) => m.vision_score >= 40,
  // ARAM (450)
  dmg_45k: (m) => m.damage_dealt >= 45000,
  kills_20: (m) => m.kills >= 20,
  low_death_aram: (m) => m.win && m.deaths <= 3,
  // Arena (1700)
  arena_win: (m) => m.win,
  dmg_50k: (m) => m.damage_dealt >= 50000,
  kills_12: (m) => m.kills >= 12
};

function buildMatchRow(matchId, puuid, matchData) {
  const p = matchData.info.participants.find(part => part.puuid === puuid);
  if (!p || !matchData.info.gameDuration) return null;

  const durationMin = matchData.info.gameDuration / 60;
  const totalCs = p.totalMinionsKilled + p.neutralMinionsKilled;

  // Récap allégé des 10 joueurs (~2 Ko)
  const recap = matchData.info.participants.map(part => ({
    puuid: part.puuid,
    teamId: part.teamId, // 100 = Bleue, 200 = Rouge
    win: part.win,
    name: part.riotIdGameName || part.summonerName || 'Inconnu',
    tag: part.riotIdTagline || '',
    champion: part.championName,
    level: part.champLevel,
    role: part.teamPosition || '',
    kills: part.kills,
    deaths: part.deaths,
    assists: part.assists,
    cs: part.totalMinionsKilled + part.neutralMinionsKilled,
    dmg: part.totalDamageDealtToChampions,
    gold: part.goldEarned,
    vision: part.visionScore,
    spells: [part.summoner1Id, part.summoner2Id],
    items: [part.item0, part.item1, part.item2, part.item3, part.item4, part.item5, part.item6]
  }));

  return {
    match_id: matchId,
    puuid,
    queue_id: matchData.info.queueId,
    champion_name: p.championName,
    role: p.teamPosition || '',
    items: [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6],
    spells: [p.summoner1Id, p.summoner2Id],
    recap,
    win: p.win,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    cs_per_min: Number((totalCs / durationMin).toFixed(1)),
    damage_dealt: p.totalDamageDealtToChampions,
    vision_score: p.visionScore,
    duration_sec: matchData.info.gameDuration,
    played_at: new Date(matchData.info.gameEndTimestamp).toISOString()
  };
}

async function evaluateChallenges() {
  const { data: challenges } = await supabase.from('challenges').select('*');
  if (!challenges?.length) return;

  // Games des 7 derniers jours dans les 3 modes autorisés uniquement
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: recentMatches } = await supabase
    .from('matches')
    .select('*')
    .in('queue_id', [420, 450, 1700])
    .gte('played_at', weekAgo);

  if (!recentMatches?.length) return;

  for (const ch of challenges) {
    const check = CHALLENGE_RULES[ch.rule_key];
    if (!check) continue;

    const matchingGames = recentMatches.filter(m => m.queue_id === ch.queue_id && check(m));
    for (const m of matchingGames) {
      await supabase
        .from('challenge_completions')
        .upsert(
          { challenge_id: ch.id, puuid: m.puuid, match_id: m.match_id },
          { onConflict: 'challenge_id,puuid', ignoreDuplicates: true }
        );
    }
  }

  // Recalculer le total de points de chaque joueur
  const { data: completions } = await supabase.from('challenge_completions').select('challenge_id, puuid');
  const rewardById = Object.fromEntries(challenges.map(c => [c.id, c.reward_points]));
  const pointsByPuuid = {};

  (completions || []).forEach(c => {
    pointsByPuuid[c.puuid] = (pointsByPuuid[c.puuid] || 0) + (rewardById[c.challenge_id] || 0);
  });

  const { data: players } = await supabase.from('players').select('puuid');
  for (const p of (players || [])) {
    await supabase.from('players').update({ points: pointsByPuuid[p.puuid] || 0 }).eq('puuid', p.puuid);
  }
}

async function syncAll() {
  const { data: players, error } = await supabase.from('players').select('*');
  if (error) throw error;

  let addedMatches = 0;

  for (const player of players) {
    console.log(`🔄 Synchro de ${player.riot_name}#${player.riot_tag}...`);

    // 1. Rang SoloQ + historique LP
    const rankRes = await fetch(`https://euw1.api.riotgames.com/lol/league/v4/entries/by-puuid/${player.puuid}`, { headers });
    if (rankRes.ok) {
      const entries = await rankRes.json();
      const soloQ = entries.find(e => e.queueType === 'RANKED_SOLO_5x5');
      if (soloQ) {
        await supabase.from('players').update({
          tier: soloQ.tier,
          rank: soloQ.rank,
          lp: soloQ.leaguePoints,
          updated_at: new Date().toISOString()
        }).eq('puuid', player.puuid);

        const { data: lastSnap } = await supabase
          .from('rank_history')
          .select('tier, rank, lp')
          .eq('puuid', player.puuid)
          .order('recorded_at', { ascending: false })
          .limit(1);

        const prev = lastSnap?.[0];
        if (!prev || prev.tier !== soloQ.tier || prev.rank !== soloQ.rank || prev.lp !== soloQ.leaguePoints) {
          await supabase.from('rank_history').insert({
            puuid: player.puuid,
            tier: soloQ.tier,
            rank: soloQ.rank,
            lp: soloQ.leaguePoints
          });
        }
      }
    }

    // 2. Récupérer les 15 derniers IDs de matchs
    const idsRes = await fetch(`https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/${player.puuid}/ids?start=0&count=15`, { headers });
    if (!idsRes.ok) continue;
    const matchIds = await idsRes.json();

    // 3. Détails + stuff + récap 5v5
    for (const matchId of matchIds) {
      const matchRes = await fetch(`https://europe.api.riotgames.com/lol/match/v5/matches/${matchId}`, { headers });
      if (!matchRes.ok) continue;
      const matchData = await matchRes.json();

      const row = buildMatchRow(matchId, player.puuid, matchData);
      if (!row) continue;

      const { error: insertErr } = await supabase
        .from('matches')
        .upsert(row, { onConflict: 'match_id,puuid' });

      if (!insertErr) addedMatches++;
    }
  }

  // 4. Auto-valider les défis de la semaine et mettre à jour les points
  await evaluateChallenges();

  return { playersCount: players.length, addedMatches };
}

module.exports = async (req, res) => {
  try {
    const result = await syncAll();
    res.status(200).json({ message: 'Synchro terminée', ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

if (require.main === module) {
  syncAll()
    .then(res => console.log('✅ Synchro terminée :', res))
    .catch(err => console.error('❌ Erreur :', err.message));
}