require('dotenv').config({ path: '.env.local' });

const RIOT_KEY = process.env.RIOT_API_KEY;
const headers = { 'X-Riot-Token': RIOT_KEY };

function buildMatchRow(matchId, puuid, matchData, playerName) {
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
    playerName,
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

module.exports = async (req, res) => {
  try {
    const name = (req.query.name || '').trim();
    const tag = (req.query.tag || '').trim();

    if (!name || !tag) {
      return res.status(400).json({ error: 'Format attendu : Pseudo#TAG' });
    }

    // 1. Récupérer le PUUID via Riot ID
    const accRes = await fetch(
      `https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`,
      { headers }
    );

    if (accRes.status === 404) return res.status(404).json({ error: `Joueur ${name}#${tag} introuvable.` });
    if (accRes.status === 401 || accRes.status === 403) return res.status(403).json({ error: 'Clé API Riot expirée ou invalide.' });
    if (accRes.status === 429) return res.status(429).json({ error: 'Limite Riot atteinte, réessaie dans quelques secondes.' });
    if (!accRes.ok) return res.status(accRes.status).json({ error: 'Erreur API Riot (Account).' });

    const account = await accRes.json();

    // 2. Rang SoloQ + liste des 10 derniers matchs en parallèle
    const [rankRes, idsRes] = await Promise.all([
      fetch(`https://euw1.api.riotgames.com/lol/league/v4/entries/by-puuid/${account.puuid}`, { headers }),
      fetch(`https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/${account.puuid}/ids?start=0&count=10`, { headers })
    ]);

    let tier = 'UNRANKED', rank = '', lp = 0;
    if (rankRes.ok) {
      const entries = await rankRes.json();
      const soloQ = entries.find(e => e.queueType === 'RANKED_SOLO_5x5');
      if (soloQ) {
        tier = soloQ.tier;
        rank = soloQ.rank;
        lp = soloQ.leaguePoints;
      }
    }

    const matchIds = idsRes.ok ? await idsRes.json() : [];

    // 3. Charger les 10 matchs par paquets de 5
    const matches = [];
    for (let i = 0; i < matchIds.length; i += 5) {
      const batch = matchIds.slice(i, i + 5);
      const results = await Promise.all(
        batch.map(async (id) => {
          const r = await fetch(`https://europe.api.riotgames.com/lol/match/v5/matches/${id}`, { headers });
          if (!r.ok) return null;
          const data = await r.json();
          return buildMatchRow(id, account.puuid, data, account.gameName);
        })
      );
      matches.push(...results.filter(Boolean));
    }

    res.status(200).json({
      player: {
        puuid: account.puuid,
        riot_name: account.gameName,
        riot_tag: account.tagLine,
        tier,
        rank,
        lp,
        points: 0,
        isExternal: true
      },
      matches
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};