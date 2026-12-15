require('dotenv').config({ path: '.env.local' });
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const RIOT_KEY = process.env.RIOT_API_KEY;

async function addPlayer(riotName, riotTag) {
  const url = `https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(riotName)}/${encodeURIComponent(riotTag)}`;
  const res = await fetch(url, { headers: { 'X-Riot-Token': RIOT_KEY } });

  if (!res.ok) {
    throw new Error(`Erreur Riot API (${res.status}) : vérifie le Pseudo#TAG ou ta clé API.`);
  }

  const account = await res.json();

  const { data, error } = await supabase
    .from('players')
    .upsert({
      riot_name: account.gameName,
      riot_tag: account.tagLine,
      puuid: account.puuid
    }, { onConflict: 'puuid' })
    .select();

  if (error) throw error;
  return data[0];
}

// Compatible Vercel (quand le site sera en ligne)
module.exports = async (req, res) => {
  try {
    const { name, tag } = req.query;
    if (!name || !tag) return res.status(400).json({ error: 'Paramètres name et tag requis' });
    const player = await addPlayer(name, tag);
    res.status(200).json({ message: 'Joueur ajouté', player });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Permet de tester directement dans ton terminal : node api/add-player.js "Pseudo" "EUW"
if (require.main === module) {
  const [name, tag] = process.argv.slice(2);
  if (!name || !tag) {
    console.log('Usage : node api/add-player.js "TonPseudo" "TonTag"');
    process.exit(1);
  }
  addPlayer(name, tag)
    .then(p => console.log('✅ Joueur ajouté dans Supabase :', p))
    .catch(err => console.error('❌ Erreur :', err.message));
}