/** What changed, newest first. */
export const UPDATES: readonly { readonly date: string; readonly changes: readonly string[] }[] = [
  {
    date: "December 25, 2026",
    changes: [
      "Zeal, the prayer that came to the game in October 2026, takes Piety's place in all four fights, for you and your opponent: 25% attack, 28% strength and 25% defence for the same drain.",
      "Noxious halberd: Jab and Fend now stab and Swipe slashes, as in the game. Swipe has the big hits, and your DMM opponent always uses it.",
      "In NH stake, DMM and Risk Fight, melee and magic no longer land more often than they should, for you or your opponent. Defensive attack styles now raise your defence.",
      "Zuriel's staff makes ice spells 10% more accurate and no longer adds extra damage on top of its own bonus. The Staff of the dead now crushes.",
      "Ice Blitz holds one tick less, and ice lets go once you are more than 10 tiles from whoever cast it.",
      "Preserve, Rapid Restore and Rapid Heal now do their work in NH stake, DMM and Risk Fight.",
      "NH stake, DMM and Risk Fight now run on the same client as Brid Lab, with its picture, walking, clicks and prayers.",
      "Items have the size they have in the game, and everything is drawn at your screen's own resolution, so nothing looks zoomed in or blurry.",
      "Choose your fight in a new window, where Start lights up once your opponent is ready. Right-click your opponent to see what they carry, and save your own setup in the journal tab.",
      "Prayer drains, stats recover over time and auto retaliate works, as in the game.",
      "The small \"i\" tells you what you are fighting: a neural network, or in Brid Lab a program.",
      "Granite maul: if attacking was the last thing you did, one or three clicks on the special attack send you after your opponent. Two clicks only prepare it.",
      "Casting Vengeance no longer interrupts your attack."
    ]
  },
  {
    date: "December 10, 2026",
    changes: [
      "Brid Lab opens in Edgeville. Walk out of the bank to start a fight.",
      "Updated attack timing, combo eating, PID, spell hits and granite maul specials.",
      "Improved terrain, character colours and camera framing. The game stays at least 765 × 503."
    ]
  },
  {
    date: "September 20, 2026",
    changes: [
      "Upgraded the Risk Fight opponent to v4, with improved combo timing and finishing pressure.",
      "Fixed bolt and blood-spell projectiles appearing too early and stopping short of their target.",
      "Starting PID is now a fresh 50/50 roll each fight. Click the PID indicator to give it to the other player.",
      "NH stake and DMM keep the same models and decision logic as the previous live release."
    ]
  },
  {
    date: "September 18, 2026",
    changes: [
      "Released Risk Fight: practise Webweaver bow, granite maul, Elder maul, and Vengeance combos against its own trained opponent.",
      "Risk Fight arrows now have visible projectiles and distance-based hit timing, with off-PID hits landing one tick later.",
      "Added exact opponent hitpoints, including zero HP, to the default opponent panel.",
      "Clicking All hides the chatbox and reveals the world underneath without zooming or recentering the camera.",
      "Walking, eating, drinking, or equipping gear cancels granite-maul auto-targeting. Preloaded specs still release when you click the opponent.",
      "Fixed Risk Fight Vengeance level checks, food and incoming-hit ordering, and lethal melee PID ordering.",
      "Recoil rings now deplete correctly; the default Risk Fight kit includes a spare ring in place of one summer pie.",
      "Corrected equipment-slot placeholders, weapon-style icons, and the auto-retaliate label across all three modes.",
      "Improved initial prayer-tab loading, spell-reordering feedback, and Risk Fight's Lunar spellbook icons."
    ]
  },
  {
    date: "September 17, 2026",
    changes: [
      "Fixed missing XP drops from instant melee hits, including Armadyl godsword attacks and specials.",
      "Added independent four- or five-tick attack speed settings for Zuriel's staff and crossbows in DMM.",
      "DMM now uses the improved ornate granite maul visuals and special-attack preloading behavior.",
      "Added an eye button to hide the practice controls; hover over the dimmed eye to reveal them.",
      "PID stays visible when the controls are hidden and sits above the special-attack buttons by default.",
      "Attack now replaces a queued manual spell while preserving configured autocast.",
      "Eating can free inventory space for a two-handed weapon switch in the same tick.",
      "Removing two equipment items in one tick preserves both changes.",
      "Using an inventory item no longer also eats or equips the target on mouse release.",
      "Blood-spell healing uses the equipment worn when casting, including Zuriel's staff's healing bonus.",
      "Added Remove trees / Restore trees, with cleared tiles available for movement and an updated minimap."
    ]
  },
  {
    date: "August 5, 2026",
    changes: [
      "DMM opponent upgraded to teacher165, the v26 ranged multi-gear prayer checkpoint: the best prayer reading of the top Elo league finishers, a balanced magic/ranged/melee mix, and strong expected damage per fight.",
      "Added the Elo league: every compatible checkpoint and scripted opponent played one full fight against every other entrant (313 entrants, 48,828 fights). teacher165 was picked as the deployed model because it was the most balanced of the top three - the leader was a no-opponent-prayer ablation and second place had noticeably weaker prayer reading.",
      "Deployed model parity is now gate-checked against the Java checkpoint: defence-prayer and policy-boundary replay gates pass within 1e-5 score tolerance.",
      "Fixed the resizable-mode minimap mask so it uses the real source mask sprite and scales with the client frame instead of assuming a fixed 145x151 mask.",
      "Fixed same-tick combat resolution order (PID): an attack now resolves against the defender's pre-movement tile when the defender already moved earlier in the same tick, matching Java's player-processing order.",
      "Removed the old aim trainer section; the site is now the NH practice client with NH stake and DMM setups."
    ]
  },
  {
    date: "June 15, 2026",
    changes: [
      "Hard mode now uses neural models for both NH stake and DMM setups.",
      "DMM Hard is using the direct-gear Java DMM checkpoint with explicit action IDs matched to the Java/TypeScript action bridge.",
      "Both large neural hard-mode models now load through deployable chunks.",
      "PID and vengeance trinket overlays are Alt-draggable and no longer overlap by default; fight deaths reset back to setup selection."
    ]
  },
  {
    date: "June 10, 2026",
    changes: [
      "Public opponents were simplified to one Hard option, with the selected setup choosing the model.",
      "NH stake Hard uses the expanded continuation model: 11,604,230 parameters, three 256-unit hidden layers, and 44,550 action outputs.",
      "The large NH stake model is served through deployable chunks so the hosted build can load it reliably."
    ]
  },
  {
    date: "June 6, 2026",
    changes: [
      "Camera zoom, fixed-client framing, context-menu anchoring, and menu close timing were tightened against source behavior.",
      "VLS regular attacks, spell/combat sounds, and sequence playback received parity fixes.",
      "Main-client mouse-wheel zoom now stays inside the client instead of scrolling the page."
    ]
  },
  {
    date: "June 5, 2026",
    changes: [
      "DMM setup added with the captured inventory, new gear, and its own hard-mode policy path.",
      "Noxious halberd, Voidwaker, VLS, Zaryte crossbow, trinket of vengeance, and bolt procs are wired in.",
      "Game sounds, continuous audio sliders, camera zoom, right-click timing, and combat animation parity were tightened."
    ]
  },
  {
    date: "June 4, 2026",
    changes: [
      "Hard-mode policy evaluation gained runtime head-to-head and cohort checks.",
      "The public shell was simplified around the playable trainer instead of internal workbench controls."
    ]
  },
  {
    date: "June 1, 2026",
    changes: [
      "Hard policy and camera framing were refreshed.",
      "Overlay projection and camera-wheel checks were expanded to catch fixed-client framing regressions."
    ]
  }
];
