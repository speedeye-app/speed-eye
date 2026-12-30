// Lidhja me Supabase (çelësi publik "anon/publishable", jo service_role)
window.RADAR_CONFIG = {
  "supabaseUrl": "https://ajkrpwnvceemlnsltsbo.supabase.co",
  "supabaseKey": "sb_publishable_nHPeQEU0WXLdprHdED4Qrw_mutayDZU",
  "arcgisKey": "AAPTaX44vcVbSW9EN65LR6_VFyg..JrALCl6eCy4yfPOnewuxUm5u1F3eWEBiStoQDbS3UlB6p_gTror_fK2SSqr60jIb9Gj0YPW0-a73xmKimzcAJ5InnRQtZDUyPVvNaR8KNs_mhjMnMp-bi2ZP_Hcbnab9tHXMvWH8bvPYFVFm4wTkCHEz78KNyp7nsqlHG4zhhHyzECYpsPkUzxaF2IpuU6PzfF3uSsS7ESVIbEEEPmg77HZsQcxRix6a1abG0JKPV4K7D7esp8d3OQ8.AT1_H3IavUib"
}
window.RK_APP_VERSION = "3.0.7 (20261230)"

window.RADAR_CONFIG.tomtomKey = "WlLq5ogtSzqUAdC3E4fkHiLujkuD3uxy"

window.RADAR_CONFIG.adminEmail = "supportnoow@gmail.com"

// NooW Chat as its own app: put the TestFlight / App Store link here when it exists (then "Install NooW Chat" opens it)
window.RADAR_CONFIG.chatAppUrl = ""

// NooW Chat calls: STUN + free TURN relay (ExpressTURN, 1 TB/month free) so calls connect on 4G too
window.RADAR_CONFIG.iceServers = [
  {urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"]},
  {urls: ["turn:free.expressturn.com:3478?transport=udp", "turn:free.expressturn.com:3478?transport=tcp"],
   username: "000000002113291134", credential: "mW45Jaq7w7oqi6nqVcIwDk9ZKzI="}
]
