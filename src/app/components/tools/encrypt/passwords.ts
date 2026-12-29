/**
 * Password helpers for the Encrypt tool: a passphrase generator (from a built-in list of
 * 1250 common English words, picked with crypto.getRandomValues) and a strength estimate.
 */

const WORD_TEXT = `
abbey able acid acorn acre actor adapt admit adult advice aerial afraid agent agile agree ahead aim
air airport alarm album alert alien alley almond alpha amaze amber ample amuse anchor angle animal
ankle answer apart apple apron arch arena argue arm armor army arrow art artist ash aside atlas atom
attic audio aunt autumn avenue avoid awake award axis baby back bacon badge bag bake baker balance
ball balloon bamboo banana band bank barn barrel base basin basket bat bath beach beam bean bear
beard beat bed bee beef begin bell below belt bench berry bicycle bike bird birth biscuit bitter
black blade blanket blast blaze blend blink bliss block bloom blossom blue blunt board boat body
boil bold bolt bone bonus book boot border bottle bottom bounce bow bowl box brain branch brass
brave bread breeze brick bridge brief bright bring brisk broad bronze brook broom brother brown
brush bubble bucket budget buffalo build bulb bull bunch bundle burger burst bus bush butter button
buzz cabin cable cactus cage cake calm camel camera camp canal candle candy canoe canvas canyon cap
captain car card cargo carpet carrot cart case cash castle cat catch cause cave cedar ceiling celery
cellar cement cereal chair chalk champ change chapter charm chart chase cheer cheese chef cherry
chess chest chicken chief child chimney chin chip choice choir chord chorus circle city civic clamp
clap clasp class claw clay clean clerk clever cliff climb clock cloth cloud clove clover clown club
coach coal coast coat cocoa coconut code coffee coin cold collar colony color comb comet comfort
comic common copper coral cord corn corner cotton couch count country course cousin cover cow crab
craft crane crate crater crayon cream credit creek crest crew cricket crisp crop cross crowd crown
crumb crust cube cup curly curve cushion cycle dairy daisy dance dandy danger dark dawn day deck
decor deep deer delta denim depot desert design desk detail dial diamond diary dice diet dinner dish
ditch dive dizzy doctor dodge dog doll dolphin dome donkey door dot double dough dove dozen draft
dragon drama drape draw dream dress drift drill drink drive drum duck dune dust dwell eager eagle
early earth easel east echo edge egg eight elbow elder element elephant elite elk ember empty energy
engine enjoy entry equal equip escape essay estate ethic evening event exact exit expert extra eye
fable fabric face fact factory fair fairy faith falcon family fancy farm fashion father feast
feather fence ferry festival fetch fever fiber field fiery fig film final finger fire fish fist flag
flair flame flash flat flavor fleet flight float flock floor flora flour flower fluid flute focal
focus fog folder folk food foot forest forge fork form fortune fossil fountain fox frame fresh
friend frog frost fruit fudge fuel fun funny fur galaxy game garage garden garlic gate gather gear
gecko gem gentle giant gift ginger giraffe glad glass gleam glide globe glove glow glue goat gold
golf good goose gorilla grace grain grand grape graph grass gravel gravy great green greet grid
grill group grove guard guest guide guitar gulf gusty gym habit hair hall hammer hand handle handy
happy harbor harp haste hat haven hawk hazel head health heart heat hedge helmet hero heron hill
hint hippo hobby holiday holly honey honor hood hook hope horn horse hotel hour house hover hub
human humid humor hunter husky hut ice icon idea ideal igloo image inch index ink inlet insect
island ivory jacket jam jar jazz jeans jelly jet jewel job jog joke jolly journey joy judge juice
juicy jungle jury kayak keen kettle key kid kind king kiss kit kitchen kite kitten kiwi knack knee
knife knot koala label lace ladder lager lake lamb lamp land lane laptop large laser latch latte
laugh lava lawn layer leaf lemon lens leopard letter level lever library lift light lilac lily lime
limit line linen lion lip liquid list little lizard llama loaf lobby lobster lock locket lodge lofty
log logic long loop lotus loud lounge loyal lucky lumber lunar lunch lyric machine magic magnet maid
mail major mango manor map maple marble march market marsh mask match maze meadow meal medal melody
melon member memory menu mercy merry metal meter metro middle mild milk mill mind mineral mint minty
mirror mist mitten mocha model modern moment money monkey month moon moose morning mosaic moss motel
mother motor mountain mouse mouth movie mud mug mural muscle museum music nail name napkin narrow
nation nature navy neck needle nest net network new nifty night noble noise noodle north nose note
novel number nurse nut oak oasis ocean octopus office olive omelet onion onset open opera orange
orbit orchard orchid organ otter outdoor outer oval oven owl owner oxygen oyster ozone pacific
paddle page paint palace palm panda panel paper parade parcel park parrot party pasta paste path
patio pause peach peak peanut pear pearl pebble pecan pencil penguin pepper perch petal piano picnic
picture pie pigeon pillow pilot pine pink pioneer pipe pirate pizza place plaid planet plank plant
plate play plaza pledge plum plush pocket poem poet point polar polka pond pony pool popcorn poppy
porch portal potato pottery powder power prairie prince print prism prize prose proud pumpkin pupil
puppy purple puzzle pyramid quail quart quarter queen quest quick quiet quill quilt quiz quota
rabbit race radar radio raft rain rainbow raisin rally ranch range rapid raven ray razor reader
ready recipe record reef relax relic remote rhino rhythm ribbon rice riddle rider ridge rigid ring
risky river road roast robin robot rock rocket rocky rodeo roof room root rope rose round route
royal ruby rug ruler rumba runway rusty sable saddle safari sail salad salmon salsa salt sample sand
sandal sandy satin sauce savor scale scarf scene school science scone scooter scout screen script
sea season seat second seed shade shadow shape shark sheep shelf shell shield shine shiny ship shirt
shoe shore shovel signal silk silky silver simple singer siren sister skate sketch ski skirt sky
slate sled sleek slice slick slope smart smile smoke snack snail snake snow snowy soap soccer sock
sofa soft soil solar solid song sonic sound soup south space spark sphere spice spicy spider spiky
spinach spirit splash sponge spoon sport sprig spring square squid stable stack stadium stage stair
stamp star statue steam steel stem step stick stone stool storm story stout stove straw stream
street string studio sugar suit summer summit sun sunny sunset supper surf surge swamp swan sweater
sweet swift swing swirl symbol syrup table tablet tail talent tango tank tape target tasty taxi tea
teacher team temple tennis tent thorn thread thunder ticket tidal tide tiger timber tiny tissue
title toast today token tomato tool tooth topaz topic torch tower town toy track tractor trade trail
train travel tray treasure tree trend tribe trick trophy trout truck trumpet trunk tulip tuna tunnel
turkey turtle tutor tweed twin ultra umbrella uncle unicorn union unit unity upper urban useful
usher valid valley value van vapor vase vault velvet venue verse vessel video view vigor village
vine vinyl violet violin visit visor vivid vocal voice volcano vote voyage wafer wagon waist walk
wall walnut waltz wand warm wave wax wealth weather web whale wheat wheel whistle white wide wild
willow wind window wing winter wire wise witty wizard wolf wonder wood wool word world worth woven
wrist yacht yard yarn year yellow yoga yogurt young yummy zebra zero zigzag zinc zipper zone zoo
`;
export const WORDS: readonly string[] = WORD_TEXT.trim().split(/\s+/);
const WORD_SET = new Set(WORDS);

/** Unbiased random integer in [0, n). */
function randomInt(n: number): number {
  const max = Math.floor(0x1_0000_0000 / n) * n;
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= max);
  return a[0] % n;
}

export function passphrase(words = 5, sep = '-'): string {
  return Array.from({ length: words }, () => WORDS[randomInt(WORDS.length)]).join(sep);
}

export const passphraseBits = (words: number) => words * Math.log2(WORDS.length);

export interface Strength { score: 0 | 1 | 2 | 3 | 4; label: string; bits: number; tip: string }

const COMMON = new Set(`password passw0rd p@ssw0rd p@ssword 123456 1234567 12345678 123456789 1234567890 qwerty qwerty123
abc123 111111 000000 123123 iloveyou admin admin123 welcome welcome1 letmein monkey dragon sunshine princess football
baseball master shadow superman batman trustno1 hello hello123 secret changeme default guest login test test123 india
india123 hotel hotel123 summer winter qazwsx asdfgh zxcvbn 1q2w3e4r 1qaz2wsx`.split(/\s+/));

const SEQS = ['abcdefghijklmnopqrstuvwxyz', '0123456789', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/**
 * Rough strength estimate in bits. Not zxcvbn, but it catches the usual weak choices: common
 * passwords, one dictionary word with digits, keyboard runs, repeats and short length.
 */
export function strength(pw: string): Strength {
  if (!pw) return { score: 0, label: '', bits: 0, tip: '' };
  const lower = pw.toLowerCase();
  let bits: number;
  const parts = lower.split(/[\s\-_.,+]+/).filter(Boolean);
  if (parts.length >= 3 && parts.every(p => WORD_SET.has(p))) {
    bits = passphraseBits(parts.length);
  } else {
    let pool = 0;
    if (/[a-z]/.test(pw)) pool += 26;
    if (/[A-Z]/.test(pw)) pool += 26;
    if (/[0-9]/.test(pw)) pool += 10;
    if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
    // Count runs (aaaa, 1234, qwerty) as a single character each.
    let eff = 0;
    for (let i = 0; i < pw.length; i++) {
      const a = lower[i - 1], b = lower[i];
      const run = a === b || SEQS.some(s => { const k = s.indexOf(a); return k >= 0 && (s[k + 1] === b || s[k - 1] === b); });
      eff += run ? 0.25 : 1;
    }
    bits = eff * Math.log2(Math.max(pool, 2));
    const core = lower.replace(/[^a-z]/g, '');
    if (COMMON.has(lower) || COMMON.has(core)) bits = Math.min(bits, 10);
    else if (core.length >= 3 && WORD_SET.has(core) && core.length >= lower.length - 4) bits = Math.min(bits, 28);
    if (/(19|20)\d\d/.test(pw)) bits -= 4;
  }
  bits = Math.max(0, Math.round(bits));
  const score = (bits < 28 ? 0 : bits < 36 ? 1 : bits < 48 ? 2 : bits < 64 ? 3 : 4) as Strength['score'];
  const label = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'][score];
  const tip = score >= 3 ? '' : pw.length < 12 ? 'Make it longer — 4 or 5 random words is easier to remember than symbols.'
    : 'Avoid names, common words with numbers, and keyboard patterns. Try "Suggest a passphrase".';
  return { score, label, bits, tip };
}
