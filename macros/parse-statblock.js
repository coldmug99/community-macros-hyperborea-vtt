/* ParseStatBlock for Hyperborea 3E Foundry VTT

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

/*
  This macro can be used in the Foundry VTT under the Hyperborea 3E
  system to quickly create actors from NPC stat blocks.
  It has been tested with a few statblocks but it is not perfect,
  and a quick check of the created actor is advisable. But it should
  hopefully reduce data entry.
  The script is designed to work with statblocks copied directly from
  the source book. Line-breaks are the major cause of issues. See
  `normalized` in parseStatBlocks(). It attempts to join lines with a
  "|" separator.
  It will attempt to populate "special" entries as "Abilities", and
  the #A / D lines as weapon items.

  v1.1.0 changes
  - #A and D are parsed into weapon items on the created actor.
    Handles: "1/1 (claw)", "3/1 (2 claws/bite)", "1/1 (bite) or 1/1
    (weapon)", "D 1d4/1d4/1d8", "D by weapon", "D 1d6 (plus poison)".
  - Stat fields are now only read from the text *before* "Special:",
    so a special ability line starting with "D " can no longer
    clobber the damage field.
  - Guards for stat blocks with no "Special:" section or no "#E".

  v1.2.0 changes
  - Abilities are now found by their headings (capitalised words
    followed by a colon) rather than by the \u0091 glyph, which only
    survives some copy/paste routes. Wrapped lines are re-joined into
    the ability they belong to, so a block with several abilities no
    longer collapses into one.
  - Ability text is wrapped in <p> tags, and a "death save" (or
    device/avoidance/sorcery/transformation) mentioned in the text
    sets the feature's save field.

  v1.4.0 changes
  - ML now keeps only the leading number; a parenthetical such as
    "ML 11 (8)" is discarded. #E, MV and ML all share one helper.
  - Fields that run together without a "|" between them are split
    apart when a later stat key appears mid-field, so "AL CE SZ M"
    and "XP 1,300 TC Q" no longer swallow the following stat.
  - Unicode minus/dash characters in the stat line are converted to
    "-" so "AC −2" imports as a number, and thousands separators are
    stripped from XP.

  v1.4.1 changes
  - MV is written to system.movement.base.value. Writing it to
    system.movement.base replaced the { value: ... } object with a
    bare string, so the sheet lost the movement rate.

  v1.5.0 changes
  - "Immunities", "Resistances" and "Vulnerabilities" abilities are
    condensed into system.resistancesVulnerabilities, e.g.
    "Immunities: cold, fear, paralysis, and poison. Resistances:
    Edged and piercing weapons inflict 1/2 damage". The full text is
    still kept as a feature item.
  - "or" inside a parenthetical no longer splits the attack field, so
    "#A 1/1 (claw or weapon)" is read as claw-or-weapon rather than
    being cut in half.

  v1.5.1 changes
  - A semicolon no longer ends the summary, so "Vulnerable to fire;
    +2 hp per die of damage" keeps the mechanic instead of stopping
    at "fire". Only a qualifying clause ("..., but blunt weapons
    inflict normal damage") is still cut. Set cutAtSemicolon to get
    the old, shorter behaviour back.
  - The summary is labelled with the heading as printed in the book,
    so a block that says "Vulnerability:" is not relabelled
    "Vulnerabilities:". Set useCanonicalLabels for the old wording.

  v1.5.2 changes
  - An undead type printed beside the name, "Skeleton (Undead Type
    1)", becomes an "Undead Type 1" ability and the actor is named
    just "Skeleton". Phenotype is set to Undead at the same time.

  v1.5.3 changes
   - handle fractional HDs: 1/2 and 1/4

  WISHLIST
  - link to treasure roll-tables if treasure list can be parsed
*/


// ---------------------------------------------------------------
// configuration
// ---------------------------------------------------------------

// default image to use for newly created actors
const avatarImg = "icons/sundries/misc/piggybank.webp";
// default image used for parsed attacks
const attackImg = "icons/svg/combat.svg";
// mark parsed attacks as equipped so they show up as ready attacks
const equipAttacks = true;
// when a stat block lists only "(weapon)", create an empty placeholder
// weapon item rather than no attack at all
const keepWeaponPlaceholder = true;

const scriptName = "ParseMonsterStatBlock";
const scriptVersion = "v1.5.2";

const KEYS = ["#E","AL","SZ","MV","DX","AC","HD","#A","D","SV","ML","XP","TC"];

// damage-type guesses, evaluated in order
const DMG_TYPE_HINTS = [
  [/spike|bite|fang|beak|sting|gore|horn|tusk|spear|javelin|arrow|bolt|dart|lance|pike|trident|pincer|proboscis|quill|barb|stab|peck/i, "piercing"],
  [/claw|talon|rake|slash|sword|scimitar|axe|blade|cutlass|dagger|knife|sabre|saber|falchion|shear/i, "slashing"],
  [/slam|fist|punch|kick|buffet|butt|stomp|crush|constrict|squeeze|tail|tentacle|club|mace|hammer|staff|flail|maul|rock|boulder|hoof|wing/i, "bludgeoning"],
];
// names that suggest a ranged / missile attack rather than melee
const MISSILE_HINTS = /bow|sling|arrow|bolt|dart|javelin|spit|spray|hurl|thrown|web|breath|quill|gaze/i;

/*
  "(weapon)" is not an attack, it is a note that the creature fights
  with whatever it is carrying. It is dropped whenever the stat block
  also lists real attacks. When it is the only thing listed, it is kept
  as an empty placeholder if keepWeaponPlaceholder is true.
*/
const WEAPON_PLACEHOLDER = /^(?:by\s+|per\s+|as\s+)?weapons?(?:\s+type)?$/i;
// parentheticals on the damage line that only restate the weapon option
const WEAPON_DMG_NOTE = /\(\s*(?:or|and)?\s*(?:by|per|as)?\s*weapons?\b[^)]*\)/gi;

// default image used for parsed abilities
const abilityImg = "icons/svg/target.svg";

/*
  Abilities whose name matches one of these is also summarised into
  system.resistancesVulnerabilities, in this order.
*/
const RESIST_KINDS = [
  ["Immunities",      /\bimmun/i],
  ["Resistances",     /\bresist/i],
  ["Vulnerabilities", /\bvulnerab|\bsuscept/i],
];
// keep those abilities as feature items as well as summarising them
const keepResistanceFeatures = true;

/*
  Undead are graded by type, which is what turning is rolled against.
  The books print it beside the name, "Skeleton (Undead Type 1)".
  Record it as an ability of its own and leave the name clean.
*/
const undeadTypeAsAbility = true;
// set the phenotype to Undead whenever a type is found
const setUndeadPhenotype = true;
const UNDEAD_TYPE_PATTERNS = [
  /\bundead\s*(?:creature\s*)?(?:type|class)\s*[:\-]?\s*([0-9]+|[IVXL]+)\b/i,
  /\btype\s*[:\-]?\s*([0-9]+|[IVXL]+)\s+undead\b/i,
];
// label the summary with the printed heading ("Vulnerability") rather
// than the canonical plural above ("Vulnerabilities")
const useCanonicalLabels = false;
// treat a bare semicolon as the end of the useful text. Off by default:
// "Vulnerable to fire; +2 hp per die of damage" needs the second half.
const cutAtSemicolon = false;
// rough character budget for each label before later sentences are dropped
const resistSummaryMax = 200;
// wording that only restates the label and can be dropped
const RESIST_LEAD = /^(?:(?:is|are|has|have)\s+)?(?:completely\s+|totally\s+|utterly\s+|entirely\s+)?(?:immune|immunity|immunities|resistant|resistance|resistances|vulnerable|vulnerability|vulnerabilities|susceptible)\s*(?:to|against|vs\.?)?\s*/i;
// a trailing clause that qualifies rather than states the effect
const RESIST_QUALIFIER = "(?:but|although|though|however|except|while|unless)";
const RESIST_TAIL = new RegExp(
  (cutAtSemicolon ? ";" : ";\\s*" + RESIST_QUALIFIER + "\\b") +
  "|,\\s*" + RESIST_QUALIFIER + "\\b", "i");

/*
  An ability heading: 1 to 5 words followed by a colon, where the first
  word is capitalised and the rest are either capitalised or short
  connectors ("of", "the", ...). An optional parenthetical is allowed,
  e.g. "Charm Gaze (Sorcery):".
  Group 1 = heading, group 2 = the rest of the line.
*/
const ABILITY_WORD = "[A-Z][A-Za-z0-9'\u2019\\-]*";
const ABILITY_TAIL = "(?:[ \\t]+(?:of|the|and|or|to|in|by|with|from|a|an|&|" + ABILITY_WORD + ")){0,4}";
const ABILITY_NAME = ABILITY_WORD + ABILITY_TAIL + "(?:[ \\t]*\\([^)]*\\))?";
const ABILITY_HEAD = new RegExp("^(" + ABILITY_NAME + ")[ \\t]*:[ \\t]*(.*)$");
// same thing, but mid-paragraph after a finished sentence
const ABILITY_INLINE = new RegExp("([.!?])[ \\t]+(" + ABILITY_NAME + "[ \\t]*:)", "g");

// a save named in an ability's text is worth recording on the feature
const SAVE_HINTS = [
  [/death\s+save|save\s+(?:vs\.?|versus)\s+death/i, "death"],
  [/transformation\s+save|save\s+(?:vs\.?|versus)\s+transformation/i, "transformation"],
  [/device\s+save|save\s+(?:vs\.?|versus)\s+device/i, "device"],
  [/avoidance\s+save|save\s+(?:vs\.?|versus)\s+avoidance/i, "avoidance"],
  [/sorcery\s+save|save\s+(?:vs\.?|versus)\s+sorcery/i, "sorcery"],
];


// ---------------------------------------------------------------
// helpers
// ---------------------------------------------------------------

function titleCase(s) {
  return s.replace(/\S+/g, w => w.charAt(0).toUpperCase() + w.slice(1));
}

function singularize(s) {
  if (/ies$/i.test(s)) return s.replace(/ies$/i, "y");
  if (/sses$/i.test(s)) return s.replace(/es$/i, "");
  if (/[^s]s$/i.test(s)) return s.replace(/s$/i, "");
  return s;
}

function guessDmgType(name) {
  for (const [re, type] of DMG_TYPE_HINTS) if (re.test(name)) return type;
  return "basic";
}

// how many parentheses are still open at the end of this string?
function openDepth(s) {
  return Math.max(0, (s.split("(").length - 1) - (s.split(")").length - 1));
}

/*
  Split "1/1 (bite) or 1/1 (weapon)" on "or", but leave an "or" that
  sits inside a parenthetical alone: "1/1 (claw or weapon)" is one
  attack group listing two options.
*/
function splitAlternatives(text) {
  const parts = [];
  const re = /\s+or\s+/gi;
  let start = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (openDepth(text.slice(0, m.index)) === 0) {
      parts.push(text.slice(start, m.index));
      start = m.index + m[0].length;
    }
  }
  parts.push(text.slice(start));
  return parts.map(s => s.trim()).filter(Boolean);
}

// does this look like something the system can roll?
function isDamageFormula(s) {
  return /^\d*d\d+([+-]\d+)?$/i.test(s.replace(/\s+/g, "")) ||
         /^\d+$/.test(s.trim());
}


// ---------------------------------------------------------------
// attack parsing
// ---------------------------------------------------------------

/*
  Parse a single "N/N (names)" chunk together with its damage chunk.
  Returns a list of { name, damage, note, dmgType, missile, rof }.
*/
function parseAttackGroup(atkText, dmgText) {
  const rateMatch = atkText.match(/(\d+)\s*\/\s*(\d+)/);
  const rate = rateMatch ? `${rateMatch[1]}/${rateMatch[2]}` : "1/1";

  const paren = atkText.match(/\(([^)]*)\)/);
  const namesRaw = paren ? paren[1] : "weapon";

  // "2 claws/bite" -> [{count:2,name:"Claw"},{count:1,name:"Bite"}]
  const groups = namesRaw
    .split(/\s*(?:\/|,|\+|\band\b|\bor\b)\s*/i)
    .map(s => s.trim())
    .filter(Boolean)
    .map(tok => {
      const m = tok.match(/^(\d+)\s+(.+)$/);
      const count = m ? Number(m[1]) : 1;
      let label = m ? m[2] : tok;
      if (count > 1) label = singularize(label);
      return { count, name: titleCase(label) };
    });

  if (!groups.length) return [];

  // one entry per individual attack, so damages can line up positionally
  const flat = [];
  groups.forEach(g => {
    for (let i = 0; i < g.count; i++) flat.push({ name: g.name, damage: "", note: "" });
  });

  const dmgParts = (dmgText || "")
    .split(/\s*[\/,]\s*/)
    .map(s => s.trim())
    .filter(Boolean);

  if (dmgParts.length === flat.length) {
    flat.forEach((a, i) => a.damage = dmgParts[i]);
  } else if (dmgParts.length === groups.length) {
    let i = 0;
    groups.forEach((g, gi) => { for (let k = 0; k < g.count; k++) flat[i++].damage = dmgParts[gi]; });
  } else if (dmgParts.length === 1) {
    flat.forEach(a => a.damage = dmgParts[0]);
  } else {
    flat.forEach((a, i) => a.damage = dmgParts[i] ?? "");
  }

  // split "1d6 (plus poison)" into a rollable formula plus a note,
  // and push anything unrollable ("by weapon") into the note
  flat.forEach(a => {
    let d = a.damage || "";
    let note = "";
    const p = d.match(/\(([^)]*)\)/);
    if (p) {
      note = p[1];
      d = d.replace(/\s*\([^)]*\)\s*/, " ").trim();
    }
    if (d && !isDamageFormula(d)) {
      note = note ? `${d} (${note})` : d;
      d = "";
    }
    a.damage = d;
    a.note = note;
  });

  // re-merge identical attacks, e.g. two claws at 1d4 -> one item, rof 2/1
  const merged = [];
  for (const a of flat) {
    const key = `${a.name}|${a.damage}|${a.note}`;
    const found = merged.find(m => m.key === key);
    if (found) found.count++;
    else merged.push({ key, name: a.name, damage: a.damage, note: a.note, count: 1 });
  }

  return merged.map(m => ({
    name: m.name,
    damage: m.damage,
    note: m.note,
    dmgType: guessDmgType(m.name),
    missile: MISSILE_HINTS.test(m.name),
    // a lone attack keeps the printed rate (handles things like 3/2)
    rof: flat.length === 1 ? rate : `${m.count}/1`
  }));
}

/*
  Parse the whole #A / D pair, including "X or Y" alternatives.
*/
function parseAttacks(atkField, dmgField) {
  if (!atkField) return [];

  // "1d3/1d3/1d4 (or per weapon)" -> "1d3/1d3/1d4"
  const dmgClean = (dmgField || "").replace(WEAPON_DMG_NOTE, "").trim();

  const atkAlts = splitAlternatives(atkField);
  const dmgAlts = splitAlternatives(dmgClean);

  let attacks = [];
  atkAlts.forEach((a, i) => {
    const d = dmgAlts.length === atkAlts.length ? dmgAlts[i] : (dmgAlts[0] ?? "");
    attacks.push(...parseAttackGroup(a, d));
  });

  // a "(weapon)" alternative is only meaningful when nothing else is listed
  const real = attacks.filter(a => !WEAPON_PLACEHOLDER.test(a.name));
  if (real.length) {
    attacks = real;
  } else if (keepWeaponPlaceholder) {
    attacks = attacks.slice(0, 1);
    attacks[0].damage = "";
    attacks[0].note = attacks[0].note || "Damage by weapon carried";
  } else {
    attacks = [];
  }

  // keep item names unique
  const seen = {};
  attacks.forEach(w => {
    if (seen[w.name]) {
      seen[w.name] += 1;
      w.name = `${w.name} ${seen[w.name]}`;
    } else seen[w.name] = 1;
  });

  return attacks;
}

/*
  Build a hyp3e weapon item from a parsed attack.
  Field layout follows a hand-entered NPC weapon (see wight.json).
*/
function buildWeaponItem(atk) {
  const desc = atk.note ? `<p>${atk.note}</p>` : "";
  return {
    name: atk.name,
    type: "weapon",
    img: attackImg,
    system: {
      description: desc,
      identified: true,
      realName: atk.name,
      realDescription: desc,
      itemAlias: "",
      aliasDescription: "",
      quantity: { value: 1, max: 1, bundle: 0 },
      isConsumable: false,
      isLightSource: false,
      location: "",
      weight: 0,
      cost: "0",
      xp: "",
      containerId: "",
      equipped: equipAttacks,
      formula: "1d20 + @str.atkMod",
      atkRoll: false,
      tn: "",
      save: "",
      damage: atk.damage,
      damage2h: "",
      dmgType: atk.dmgType,
      duration: "",
      affected: "",
      type: atk.missile ? "missile" : "melee",
      melee: !atk.missile,
      missile: atk.missile,
      baseWeapon: "",
      wc: 0,
      hands: 1,
      range: { short: 0, medium: 0, long: 0 },
      rof: atk.rof,
      atkMod: 0,
      dmgMod: 0,
      wpnMaster: false,
      wpnGrandmaster: false,
      isGrenade: false,
      isAreaEffect: false,
      usesAmmo: false,
      inStorage: false
    }
  };
}


// ---------------------------------------------------------------
// ability parsing
// ---------------------------------------------------------------

/*
  Split everything after "Special:" into one entry per ability.
  An ability starts at a heading; every following line is treated as a
  continuation of it until the next heading is found.
  Returns a list of { name, text }.
*/
function parseSpecials(text) {
  if (!text) return [];

  const prepared = text
    // the glyph the book uses as an ability bullet, when it survives
    .replace(/\u{0091}/gu, "\n")
    // soft hyphen and hyphen-at-end-of-line from the PDF
    .replace(/\u00ad/g, "")
    // if the text arrives as one long line, break before inline headings
    .replace(ABILITY_INLINE, "$1\n$2");

  const abilities = [];
  let current = null;

  for (const rawLine of prepared.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const m = line.match(ABILITY_HEAD);
    if (m) {
      current = { name: m[1].trim(), text: m[2].trim() };
      abilities.push(current);
    } else if (current) {
      // wrapped continuation of the ability above
      current.text = (current.text + " " + line).replace(/\s+/g, " ").trim();
    }
    // anything before the first heading is left in the biography only
  }

  return abilities;
}

/*
  Boil an immunity / resistance ability down to the shortest phrase
  that still says what it does:
    "Immune to cold, fear, paralysis, and poison."
      -> "cold, fear, paralysis, and poison"
    "Edged and piercing weapons inflict 1/2 damage to skeletons (dice
     halved ...), but blunt weapons inflict normal damage."
      -> "Edged and piercing weapons inflict 1/2 damage"
  Parentheticals, qualifying clauses and references to the creature's
  own name are all dropped.
*/
function condenseResistText(text, selfName) {
  // "Skeleton (Undead Type 1)" -> "skeleton"
  const self = (selfName || "").replace(/\s*\([^)]*\)/g, "").trim().toLowerCase();
  const selfRe = self
    ? new RegExp("\\s+(?:to|against|on|from|by)\\s+(?:the\\s+)?" +
        self.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "e?s?\\b", "ig")
    : null;

  const cleaned = (text || "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+([,;.])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  const bits = [];
  for (const sentence of cleaned.split(/[.!?]+\s*/)) {
    let clause = sentence.split(RESIST_TAIL)[0].trim();
    clause = clause.replace(RESIST_LEAD, "").replace(/^to\s+/i, "");
    if (selfRe) clause = clause.replace(selfRe, "");
    clause = clause.replace(/[\s,;.]+$/, "").trim();
    if (clause) bits.push(clause);
  }

  const kept = [];
  let len = 0;
  for (const b of bits) {
    if (kept.length && len + b.length + 2 > resistSummaryMax) break;
    kept.push(b);
    len += b.length + 2;
  }
  return kept.join("; ");
}

/*
  "Immunities: cold, fear, paralysis, and poison. Resistances: ..."
*/
function buildResistSummary(specials, selfName) {
  const parts = [];
  for (const [label, re] of RESIST_KINDS) {
    (specials || [])
      .filter(sp => re.test(sp.name))
      .forEach(sp => {
        const text = condenseResistText(sp.text, selfName);
        if (!text) return;
        const head = useCanonicalLabels ? label : sp.name.replace(/\s*:\s*$/, "").trim();
        parts.push(`${head}: ${text}`);
      });
  }
  return parts.join(". ");
}

function isResistAbility(ability) {
  return RESIST_KINDS.some(([, re]) => re.test(ability.name));
}

function guessSave(text) {
  for (const [re, save] of SAVE_HINTS) if (re.test(text)) return save;
  return "";
}

/*
  Build a hyp3e feature item from a parsed ability.
  Field layout follows a hand-entered NPC feature (see wight.json).
*/
function buildAbilityItem(ability) {
  const desc = `<p>${ability.text}</p>`;
  return {
    name: ability.name,
    type: "feature",
    img: abilityImg,
    system: {
      friendlyName: "",
      description: desc,
      identified: true,
      realName: ability.name,
      realDescription: desc,
      itemAlias: "",
      aliasDescription: "",
      formula: "",
      atkRoll: false,
      tn: "",
      save: guessSave(ability.text),
      damage: "",
      damage2h: "",
      dmgType: "basic",
      affected: "",
      class: "",
      level: "",
      rollMode: "publicroll"
    }
  };
}


// ---------------------------------------------------------------
// stat field repair
// ---------------------------------------------------------------

const KEY_SET = new Set(KEYS.map(k => k.toUpperCase()));

function hasOpenParen(s) {
  return (s.split("(").length - 1) > (s.split(")").length - 1);
}

/*
  Line breaks inside a stat field become "|" during normalisation, which
  chops fields like "#A 3/1 (claw/claw/ | bite) or 1/1 (weapon)" in half.
  Re-join any segment that does not start with a known key, and any
  segment that follows a field with an unclosed parenthesis.
*/
function mergeWrappedFields(parts) {
  const fields = [];
  for (const part of parts) {
    const first = (part.match(/^(\S+)/) || [])[1] ?? "";
    const isKey = KEY_SET.has(first.toUpperCase().replace(/[:.,]$/, ""));
    const prev = fields[fields.length - 1];
    if (fields.length && (hasOpenParen(prev) || !isKey)) {
      fields[fields.length - 1] = `${prev} ${part}`.replace(/\s+/g, " ").trim();
    } else {
      fields.push(part);
    }
  }
  return fields;
}


/*
  Some blocks omit the "|" between two stats, e.g. "AL CE SZ M" or
  "XP 1,300 TC Q". Split a field whenever a *later* stat key shows up
  inside it. Only keys further along the printed order count, so a
  stray "D" inside an attack list cannot start a new field, and text
  inside parentheses is left alone.
*/
function splitEmbeddedKeys(field) {
  const fields = [];
  let cur = [];
  let curIdx = -1;
  let depth = 0;

  for (const tok of field.split(/\s+/)) {
    const clean = tok.toUpperCase().replace(/[:.,]+$/, "");
    const ki = depth === 0 ? KEYS.findIndex(k => k.toUpperCase() === clean) : -1;

    if (ki > curIdx && cur.length) {
      fields.push(cur.join(" "));
      cur = [tok];
      curIdx = ki;
    } else {
      if (!cur.length && ki >= 0) curIdx = ki;
      cur.push(tok);
    }

    depth += (tok.split("(").length - 1) - (tok.split(")").length - 1);
    if (depth < 0) depth = 0;
  }

  if (cur.length) fields.push(cur.join(" "));
  return fields;
}

/*
  "Skeleton (Undead Type 1)" or "turned as type 7 Undead" -> "1", "7"
*/
function findUndeadType(text) {
  for (const re of UNDEAD_TYPE_PATTERNS) {
    const m = (text || "").match(re);
    if (m) return m[1].toUpperCase();
  }
  return "";
}

function undeadAbility(type) {
  return {
    name: `Undead Type ${type}`,
    text: `Turned as an undead creature of type ${type}.`
  };
}

/*
  Move the undead type out of the name and into the ability list. An
  ability that already states the type is renamed rather than
  duplicated, so OSRIC's "Turned as Undead" becomes "Undead Type 7".
*/
function applyUndeadType(name, specials) {
  let cleanName = (name || "").trim();
  let type = findUndeadType(cleanName);
  if (type) {
    cleanName = cleanName
      .replace(/\s*\(([^)]*)\)/g, (m, inner) => (findUndeadType(inner) ? "" : m))
      .replace(/\s{2,}/g, " ")
      .replace(/[\s,;-]+$/, "")
      .trim();
  }

  const stated = (specials || []).find(sp => findUndeadType(`${sp.name}. ${sp.text}`));
  if (!type && stated) type = findUndeadType(`${stated.name}. ${stated.text}`);

  if (type && undeadTypeAsAbility) {
    if (stated) stated.name = `Undead Type ${type}`;
    else specials.unshift(undeadAbility(type));
  }

  return { name: cleanName, undeadType: type };
}

/*
  Pull a trailing parenthetical off a stat value.
  "1 (1d3)" -> { value: "1", note: "1d3" }
*/
function splitParenthetical(s) {
  const v = (s ?? "").trim();
  const m = v.match(/\(([^)]*)\)/);
  return m
    ? { value: v.replace(/\s*\([^)]*\)\s*/, " ").trim(), note: m[1].trim() }
    : { value: v, note: "" };
}


// ---------------------------------------------------------------
// stat block parsing
// ---------------------------------------------------------------

function parseStatblock(statblock) {
    const [_, name, body] = statblock.match(/^([^:]+):\s*(.*)$/s);

    // only read stat fields from the part before "Special:", otherwise
    // a special ability line can be mistaken for a stat key
    const specialIdx = body.search(/Special\s*:/);
    const statPart = specialIdx >= 0 ? body.slice(0, specialIdx) : body;

    // Replace newlines with a separator
    const normalized = statPart
      // unicode minus / dashes so "AC −2" reads as a number
      .replace(/[\u2212\u2012\u2013\u2014]/g, "-")
      .replace(/\r?\n\s*/g, " | ");

    const stats = {};
    stats["raw"] = body.replace(/\r?\n/g, "<br>").concat(
      "<br><br><em>Imported using  ",
      scriptName, " ", scriptVersion, "</em>");

    mergeWrappedFields(
        normalized
          .split("|")
          .map(s => s.trim())
          .filter(Boolean))
        .flatMap(splitEmbeddedKeys)
        .forEach(field => {
            const m = field.match(/^(\S+)\s*(.*)$/);
            if (m) stats[m[1]] = m[2].trim();
        });

    // num encountered: "1 (1d3)" -> wilderness 1, lair 1d3
    const enc = splitParenthetical(stats["#E"]);
    stats["numEnc"] = enc.value;
    stats["numEncLair"] = enc.note;

    // other MV: "20 (fly 40)" -> base 20, other "fly 40"
    const mv = splitParenthetical(stats["MV"]);
    stats["MV"] = mv.value;
    stats["otherMV"] = mv.note;

    // morale: "11 (8)" -> 11, the parenthetical value is dropped
    stats["ML"] = splitParenthetical(stats["ML"]).value;

    // xp: drop thousands separators so "1,300" stays a number
    stats["XP"] = (stats["XP"] ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1");

    // dice-ify HD field. FA also affected.
    const hd = stats["HD"] ?? "1";
    if (hd.match(/\+/)) {
      const hdParts = hd.split("+");
      stats["HD"] = hdParts[0].concat("d8+").concat(hdParts[1]);
      stats["FA"] = hdParts[0];
    } else {
      // handle fractional HD
      if (hd.match(/½/)) {
        stats["FA"] = 0;
        stats["HD"] = "1d4";
      } else if (hd.match(/¼/)) {
        stats["FA"] = 0;
        stats["HD"] = "1d2";
      } else {
        stats["FA"] = hd;
        stats["HD"] = hd.concat("d8");
      }
    }

    // attacks
    stats["attacks"] = parseAttacks(stats["#A"], stats["D"]);

    // handle specials
    stats["specials"] = specialIdx >= 0
      ? parseSpecials(body.slice(specialIdx).replace(/^Special\s*:/, ""))
      : [];

    // undead type: out of the name, into the ability list
    const undead = applyUndeadType(name, stats["specials"]);
    stats["phenotype"] = (undead.undeadType && setUndeadPhenotype) ? "Undead" : "";

    stats["resistances"] = buildResistSummary(stats["specials"], undead.name);

    return { name: undead.name, stats };
}

async function createNewNpc(statBlock) {
  const parsed = parseStatblock(statBlock);

  const actorData = {
    type: "npc",
    name: parsed.name,
    img: avatarImg,
    "system.encWild": parsed.stats["numEnc"],
    "system.encLair": parsed.stats["numEncLair"],
    "system.alignment": parsed.stats["AL"],
    "system.size": parsed.stats["SZ"],
    "system.movement.base.value": parsed.stats["MV"],
    "system.otherMv.value": parsed.stats["otherMV"],
    "system.attributes.dex.value": parsed.stats["DX"],
    "system.ac.value": parsed.stats["AC"],
    "system.fightingAbility.value" : parsed.stats["FA"],
    "system.hd": parsed.stats["HD"],
    "system.atkRate": parsed.stats["#A"],
    "system.saves.avoidance.value": parsed.stats["SV"],
    "system.saves.death.value": parsed.stats["SV"],
    "system.saves.device.value": parsed.stats["SV"],
    "system.saves.sorcery.value": parsed.stats["SV"],
    "system.saves.transformation.value": parsed.stats["SV"],
    "system.morale": parsed.stats["ML"],
    "system.xp": parsed.stats["XP"],
    "system.treasure": parsed.stats["TC"],
    "system.resistancesVulnerabilities": parsed.stats["resistances"],
    "system.biography": parsed.stats["raw"]
  };
  if (parsed.stats["phenotype"]) actorData["system.phenotype"] = parsed.stats["phenotype"];

  const newNpc = await Actor.create(actorData);

  // handle attacks
  const attacks = parsed.stats["attacks"] ?? [];
  if (attacks.length) {
    await newNpc.createEmbeddedDocuments("Item", attacks.map(buildWeaponItem));
  }

  // handle specials
  let specials = parsed.stats["specials"] ?? [];
  if (!keepResistanceFeatures) specials = specials.filter(sp => !isResistAbility(sp));
  if (specials.length) {
    await newNpc.createEmbeddedDocuments("Item", specials.map(buildAbilityItem));
  }

  ui.notifications.info(
    `${parsed.name} created with ${attacks.length} attack(s) and ` +
    `${specials.length} ability/abilities.`);
}

new Dialog({
  title:'ParseNPCStatBlock',
  content:`
    <form>
      <div class="form-group">
        <label>Enter Hyperborea 3E Monster statblock</label>
      </div>
      <div class="form-group">
        <textarea id="statdata" name="statdata" rows="12" cols="80"></textarea>
      </div>
    </form>`,
  buttons:{
    yes: {
      icon: "<i class='fas fa-play'></i>",
      label: `Create NPC`
    }},
  default:'yes',
  close: html => {
    let result = html.find('textarea[name=\'statdata\']');
    if (result.val()!== '') {
        let statBlock = result.val();
        createNewNpc(statBlock);
      }
    }
}).render(true);
