require('dotenv').config({ path: '.env.local' });
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const RIOT_KEY = process.env.RIOT_API_KEY;
const headers = { 'X-Riot-Token': RIOT_KEY };

async function syncAll() {
  const { data: players, error } = await supabase.from('players').select('*');
  if (error) throw error;

  let addedMatches = 0;

  for (const player of players) {
    console.log(`🔄 Synchro de ${player.riot_name}#${player.riot_tag}...`);

    // 1. Récupérer le rang SoloQ (League-V4)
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
    } // <-- C'est cette accolade qui manquait

    // 2. Récupérer les 15 derniers IDs de matchs (Match-V5)
    const idsRes = await fetch(`https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/${player.puuid}/ids?start=0&count=15`, { headers });
    if (!idsRes.ok) continue;
    const matchIds = await idsRes.json();

    // 3. Récupérer les détails de chaque match
    for (const matchId of matchIds) {
      const matchRes = await fetch(`https://europe.api.riotgames.com/lol/match/v5/matches/${matchId}`, { headers });
      if (!matchRes.ok) continue;
      const matchData = await matchRes.json();

      const p = matchData.info.participants.find(part => part.puuid === player.puuid);
      if (!p) continue;

      const durationMin = matchData.info.gameDuration / 60;
      const totalCs = p.totalMinionsKilled + p.neutralMinionsKilled;

      const { error: insertErr } = await supabase.from('matches').upsert({
        match_id: matchId,
        puuid: player.puuid,
        queue_id: matchData.info.queueId,
        champion_name: p.championName,
        win: p.win,
        kills: p.kills,
        deaths: p.deaths,
        assists: p.assists,
        cs_per_min: Number((totalCs / durationMin).toFixed(1)),
        damage_dealt: p.totalDamageDealtToChampions,
        vision_score: p.visionScore,
        duration_sec: matchData.info.gameDuration,
        played_at: new Date(matchData.info.gameEndTimestamp).toISOString()
      }, { onConflict: 'match_id,puuid' });

      if (!insertErr) addedMatches++;
    }
  }

  return { playersCount: players.length, addedMatches };
}

// Compatible Vercel
module.exports = async (req, res) => {
  try {
    const result = await syncAll();
    res.status(200).json({ message: 'Synchro terminée', ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Test direct en terminal : node api/sync.js
if (require.main === module) {
  syncAll()
    .then(res => console.log('✅ Synchro terminée :', res))
    .catch(err => console.error('❌ Erreur :', err.message));
}