require('dotenv').config({ path: '.env.local' });
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const headers = { 'X-Riot-Token': process.env.RIOT_API_KEY };

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function riotFetch(url) {
  while (true) {
    const res = await fetch(url, { headers });
    if (res.status === 429) {
      const wait = (Number(res.headers.get('Retry-After')) || 10) + 1;
      console.log(`⏳ Limite Riot atteinte, pause de ${wait}s...`);
      await sleep(wait * 1000);
      continue;
    }
    return res;
  }
}

function buildMatchRow(matchId, puuid, matchData) {
  const p = matchData.info.participants.find(part => part.puuid === puuid);
  if (!p || !matchData.info.gameDuration) return null;

  const durationMin = matchData.info.gameDuration / 60;
  const totalCs = p.totalMinionsKilled + p.neutralMinionsKilled;

  const recap = matchData.info.participants.map(part => ({
    puuid: part.puuid,
    teamId: part.teamId,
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

async function backfill(targetCount = 100, queueFilter = 'all', onlyPlayerName = null) {
  let query = supabase.from('players').select('*');
  if (onlyPlayerName) query = query.ilike('riot_name', onlyPlayerName);

  const { data: players, error } = await query;
  if (error) throw error;

  const queueParam = queueFilter === 'soloq' ? '&queue=420' : '';
  const label = queueFilter === 'soloq' ? 'SoloQ uniquement' : 'toutes files';

  for (const player of players) {
    console.log(`\n📥 Aspiration (${label}, max ${targetCount}) pour ${player.riot_name}#${player.riot_tag}...`);

    // On ignore uniquement les matchs déjà en base QUI ont déjà leur récap rempli
    const { data: existing } = await supabase
      .from('matches')
      .select('match_id, recap')
      .eq('puuid', player.puuid);

    const completeIds = new Set(
      (existing || [])
        .filter(m => Array.isArray(m.recap) && m.recap.length > 0)
        .map(m => m.match_id)
    );

    let allIds = [];
    for (let start = 0; start < targetCount; start += 100) {
      const count = Math.min(100, targetCount - start);
      const idsRes = await riotFetch(
        `https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/${player.puuid}/ids?start=${start}&count=${count}${queueParam}`
      );
      if (!idsRes.ok) break;
      const batch = await idsRes.json();
      if (!batch.length) break;
      allIds.push(...batch);
      await sleep(1250);
    }

    const toFetch = allIds.filter(id => !completeIds.has(id));
    console.log(`   → ${allIds.length} trouvés, ${completeIds.size} déjà complets, ${toFetch.length} à télécharger/compléter.`);

    let saved = 0;
    for (const matchId of toFetch) {
      const matchRes = await riotFetch(`https://europe.api.riotgames.com/lol/match/v5/matches/${matchId}`);
      await sleep(1250);
      if (!matchRes.ok) continue;

      const matchData = await matchRes.json();
      const row = buildMatchRow(matchId, player.puuid, matchData);
      if (!row) continue;

      const { error: insertErr } = await supabase
        .from('matches')
        .upsert(row, { onConflict: 'match_id,puuid' });

      if (!insertErr) {
        saved++;
        if (saved % 10 === 0 || saved === toFetch.length) {
          console.log(`   ✅ ${saved}/${toFetch.length} sauvegardés`);
        }
      }
    }
  }

  console.log('\n🎉 Aspiration terminée !');
}

const countArg = Number(process.argv[2]) || 100;
const queueArg = (process.argv[3] || 'all').toLowerCase();
const nameArg = process.argv[4] || null;

backfill(countArg, queueArg, nameArg).catch(err => console.error('❌ Erreur :', err.message));