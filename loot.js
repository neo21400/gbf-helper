const blueChestIcon = "https://gbf.wiki/images/thumb/b/b1/Icon_Blue_Chest.png/25px-Icon_Blue_Chest.png";
const redChestIcon = "https://gbf.wiki/images/thumb/f/f0/Icon_Red_Chest.png/25px-Icon_Red_Chest.png";
const goldChestIcon = "https://gbf.wiki/images/thumb/3/32/Icon_Gold_Chest.png/25px-Icon_Gold_Chest.png";
const greenChestIcon = "https://gbf.wiki/images/thumb/4/4c/Icon_Green_Chest.png/25px-Icon_Green_Chest.png";
const swordIcon = "https://gbf.wiki/images/thumb/9/93/Item_kind_icon_001.png/25px-Item_kind_icon_001.png";

// Экранирование для вставки данных (имена предметов приходят от игры/импорта/сервера
// синхронизации) в innerHTML — без него возможна HTML-инъекция в страницу расширения
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// type содержит слэш (например "item/article"), поэтому encodeURIComponent не подходит —
// вместо этого вырезаем всё, кроме безопасных для пути символов
const gbfItem = (type, id) => `https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_mid/sp/assets/${String(type).replace(/[^\w\/-]/g, '')}/s/${String(id).replace(/[^\w.-]/g, '')}.jpg`;
const gbfElement = (element) => {
    switch (element) {
        case '1': return "https://gbf.wiki/thumb.php?f=Label_Element_Fire.png&w=60";
        case '2': return "https://gbf.wiki/thumb.php?f=Label_Element_Water.png&w=60";
        case '3': return "https://gbf.wiki/thumb.php?f=Label_Element_Earth.png&w=60";
        case '4': return "https://gbf.wiki/thumb.php?f=Label_Element_Wind.png&w=60";
        case '5': return "https://gbf.wiki/thumb.php?f=Label_Element_Light.png&w=60";
        case '6': return "https://gbf.wiki/thumb.php?f=Label_Element_Dark.png&w=60";
    }
}

// Ключи сундуков в записи боя, которые показывает трекер (90 — артефакты, у них нет id предмета).
// Иконки есть не для всех: у дерева, серебра и фиолетового их на вики нет
const CHEST_META = {
    1: { label: "wood chests" },
    2: { label: "silver chests" },
    3: { label: "gold chests", icon: goldChestIcon },
    4: { label: "red chests", icon: redChestIcon },
    11: { label: "blue chests", icon: blueChestIcon },
    13: { label: "purple chests" },
    16: { label: "green chests", icon: greenChestIcon }
};
const LOOT_CHEST_KEYS = Object.keys(CHEST_META).map(Number);

// Общий на всё окно справочник предметов, собирается из всех записанных боёв
// (см. indexItems). Записи из бэкафилла приходят без имени — в ответе игры его
// нет ни в каком виде — поэтому имя разрешается здесь, при отрисовке, а не
// пишется в саму запись: тогда предмет, впервые выпавший живьём сегодня,
// подписывается и во всех давно импортированных боях.
let itemCatalog = {};
// Он же, но по паре «папка картинки/id»: по одному id предмет не опознать —
// 1 это и Blue Sky Crystal (материал), и Coronation Ring (item/npcaugment).
let itemCatalogByKey = {};
// Справочник имён с экрана предметов игры, обновляется фоном при скане
// (см. refreshItemNames). Нужен там, где имени взять больше неоткуда: у лута из
// истории боёв его нет в ответе игры, а у закреплённых предметов на чистом
// профиле нет ни одной записи, из которой его можно было бы узнать.
let itemNames = { byKind: {}, byType: {}, byId: {} };
// Материалы — вид 10, папка item/article. Всё, что падает в рейдах, это почти
// всегда они, поэтому общий справочник по одному id собран под них.
const MATERIAL_KIND = "10";
const MATERIAL_TYPE = "item/article";
const itemName = (item) => {
    if (item.name) return item.name;
    const id = `${item.id}`;
    // Точные ключи: сначала то, что уже падало живьём (там имя от самой игры),
    // потом справочник с экрана предметов
    if (item.type && itemCatalogByKey[`${item.type}/${id}`]) return itemCatalogByKey[`${item.type}/${id}`].name;
    const byKind = item.kind && itemNames.byKind[item.kind];
    if (byKind && byKind[id]) return byKind[id];
    const byType = item.type && itemNames.byType[item.type];
    if (byType && byType[id]) return byType[id];
    // Дальше идёт поиск по одному id, а он врёт для всего, что не материал:
    // кольцо с id 1 получало бы имя материала с id 1. Лучше «#1», чем чужое имя.
    const isMaterial = item.kind ? item.kind === MATERIAL_KIND
        : (!item.type || item.type === MATERIAL_TYPE);
    if (!isMaterial) return "";
    const known = itemCatalog[parseInt(item.id)];
    if (known && known.name) return known.name;
    return itemNames.byId[id] || "";
};
// Пока имя неизвестно нигде, показываем id: пустая строка выглядела бы как баг
const itemLabel = (item) => itemName(item) || `#${item.id}`;

// Ключ предмета для всего, что группирует и считает. Одного id мало: в Akasha
// под id 1 падают сразу три разных предмета — Blue Sky Crystal (item/article),
// Coronation Ring (item/npcaugment) и Weapon Plus Mark (item/bonusstock). Пока
// ключом был id, они складывались в одну строку, и получалось, что кольцо
// «выпадает по 2 и 3 штуки».
const itemKey = (item) => `${item.type || (item.kind ? `kind${item.kind}` : MATERIAL_TYPE)}/${item.id}`;
// Обратно: из ключа восстанавливаем предмет, когда самой записи нет (пин на то,
// что в этом рейде ни разу не выпало)
const itemFromKey = (key) => {
    const at = `${key}`.lastIndexOf("/");
    return at < 0
        ? { id: key, type: "" }
        : { id: key.slice(at + 1), type: key.slice(0, at).startsWith("kind") ? "" : key.slice(0, at) };
};

// Номер сундука, в котором предмет выпал в последний раз, и промежутки между
// всеми его дропами. Первый промежуток считается от начала записей: до него
// могло быть сколько угодно неучтённых сундуков, поэтому он и подписан иначе.
const lastDropAt = (perChest) => (perChest && perChest.at.length) ? perChest.at[perChest.at.length - 1] : 0;
const dropGaps = (perChest) => {
    const at = (perChest && perChest.at) || [];
    return at.map((n, i) => n - (i ? at[i - 1] : 0));
};

// У ходового материала дропов тысячи, и вываливать их все — мёртвый DOM ради
// хвоста, который никто не прокрутит. Показываем последние.
const HISTORY_ROWS = 30;

function buildDropHistory(perChest, opened, unit) {
    const el = document.createElement("div");
    el.className = "drop-history";
    const gaps = dropGaps(perChest);
    if (!gaps.length) {
        el.innerHTML = `<div class="detail-row"><span>never dropped in ${esc(opened)} ${esc(unit)}</span></div>`;
        return el;
    }
    const since = opened - lastDropAt(perChest);
    const perDrop = opened / gaps.length;
    const longest = Math.max(...gaps, since, 1);
    const shown = gaps.slice(-HISTORY_ROWS);
    const hidden = gaps.length - shown.length;
    const bar = (n, dry) => `<span class="gap-track"><span class="gap-bar${dry ? " gap-bar-dry" : ""}"`
        + ` style="width:${Math.max(2, Math.round(n / longest * 100))}%"></span></span>`;
    const rows = shown.map((gap, i) => {
        const n = hidden + i;
        // У первого дропа промежуток отсчитан от начала записей, а не от
        // прошлой находки, поэтому и подпись другая: «на таком-то сундуке»
        const label = n === 0
            ? `#1 &mdash; at ${esc(gap)}`
            : `#${esc(n + 1)} &mdash; after ${esc(gap)}`;
        return `<div class="detail-row gap-row"><span>${label}</span>${bar(gap, false)}</div>`;
    }).join("");
    // Засуха вдвое длиннее обычного интервала — то же правило, что подсвечивает пин
    const dry = since > perDrop * 2;
    el.innerHTML = `<div class="detail-row drop-history-head">
            <span>${esc(gaps.length)} drop${gaps.length === 1 ? "" : "s"} in ${esc(opened)} ${esc(unit)}</span>
            <span>1 per ${perDrop.toFixed(1)}</span>
        </div>`
        + (hidden ? `<div class="detail-row gap-more">${esc(hidden)} earlier drop${hidden === 1 ? "" : "s"} not shown</div>` : "")
        + rows
        + `<div class="detail-row gap-row${dry ? " gap-dry" : ""}"><span>now &mdash; ${esc(since)} since</span>${bar(since, dry)}</div>`;
    return el;
}

// CDN раскладывает предметы по нескольким каталогам, и по одному id категорию
// не вычислить: 20001 лежит в item/article, а 20004 — в item/evolution.
// Поэтому берём первичную догадку, а промахи добираются перебором ниже.
const ICON_TYPES = ["item/article", "item/evolution", "item/npcarticle", "weapon", "summon", "npc"];
const guessItemType = (id) => {
    const s = `${id}`;
    // Десятизначные id: 1… оружие, 2… саммон, 3… персонаж
    if (/^\d{10}$/.test(s)) {
        if (s[0] === "1") return "weapon";
        if (s[0] === "2") return "summon";
        if (s[0] === "3") return "npc";
    }
    return "item/article";
};

// Badge и Crystal не лежат на CDN игры под своим id — для них статические картинки с вики
const itemIcon = (item) => {
    const id = `${item.id}`;
    const name = itemName(item);
    if (name == "Badge" && id.slice(-2, -1) == "1") return "https://gbf.wiki/images/3/33/Silver_Badge_square.jpg";
    if (name == "Badge" && id.slice(-2, -1) == "0") return "https://gbf.wiki/images/b/b7/Gold_Badge_square.jpg";
    if (name == "Crystal") return "https://gbf.wiki/images/e/ed/Crystal.jpg";
    const known = itemCatalog[parseInt(item.id)];
    return gbfItem(item.type || (known && known.type) || guessItemType(id), item.id);
};

// Тип предмета известен не всегда: у пинов по умолчанию его негде взять, пока
// пользователь не отыграл ни одного боя, а бэкафилл из истории имён и типов не
// приносит. Вместо битой картинки перебираем остальные каталоги CDN. Событие
// error не всплывает, поэтому слушаем на фазе перехвата.
document.addEventListener("error", (e) => {
    const img = e.target;
    if (!img || img.tagName !== "IMG") return;
    const m = /\/img_mid\/sp\/assets\/(.+)\/s\/([\w.-]+)\.jpg/.exec(img.src);
    if (!m) return; // не картинка предмета с CDN игры (вики, иконки сундуков)
    const tried = (img.dataset.iconTried ? img.dataset.iconTried.split("|") : []).concat(m[1]);
    const next = ICON_TYPES.find(t => !tried.includes(t));
    if (!next) return; // варианты кончились — оставляем как есть, чтобы не зациклиться
    img.dataset.iconTried = tried.join("|");
    img.src = gbfItem(next, m[2]);
}, true);

const raidIDs = {
    /*HL*/305311: "SUBHL", 305491: "Hexa", 305581: "Faa Zero", 305701: "Versusia",
    /*BARS*/301061: "PBHL", 303251: "Akasha", 305161: "GOHL", 303141: "UBAHL", 305571: "The World",
    /*REVANS*/305381: "Mugen", 305391: "Diaspora", 305401: "Siegfried", 305411: "Seofon", 305421: "Cosmos", 305431: "Agastia",
    /*OMEGA III*/305601: "Tiamat Aura", 305611: "Colossus Ira", 305631: "Leviathan Mare", 305641: "Yggdrasil Arbos", 305591: "Luminiera Credo", 305621: "Celeste Ater",
    /*6-DRAGONS*/305191: "Wilnas", 305201: "Wamdus", 305211: "Galleon", 305221: "Ewiyar", 305231: "Lu Woh", 305241: "Fediel",
    /*ENEADS*/305321: "Atum", 305331: "Tefnut", 305341: "Bennu", 305351: "Ra", 305361: "Horus", 305371: "Osiris",
    /*Other Impossibles*/300441: "Tia Impossible", 300491: "Colo Impossible", 300511: "Levi Impossible", 300531: "Yggy Impossible", 300561: "Lumi Impossible", 300581: "Celeste Impossible", 303151: "Shiva", 303161: "Europa", 303171: "Alexiel", 303181: "Grimnir", 303191: "Metatron", 303221: "Avatar", 300471: "Rose Queen", 303241: "Tia Malice", 305151: "Levi Malice", 305251: "Phronesis", 305271: "Lumi Malice", 305291: "Anima-Animus", 305481: "Legion Void", 303231: "HLQL", 303271: "Faa", 303291: "Four Primarchs", 305171: "Lindwurm", 303281: "FaaHL", 305281: "Belial", 305181: "Bubz",
    300041: "Tia", 300091: "Colo", 300151: "Levi", 300191: "Yggy", 300221: "Adversa", 300251: "Celeste",
    300051: "Tia Ω", 300101: "Colo Ω", 300161: "Levi Ω", 300261: "Yggy Ω", 300271: "Lumi Ω", 300281: "Celeste Ω",
    301071: "Athena", 300481: "Grani", 301371: "Baal", 301381: "Garuda", 300461: "Odin", 300551: "Lich", 301051: "Grand Order", 300291: "Proto Baha",
    301671: "Huanglong", 301681: "Qilin", 303101: "Michael", 303091: "Gabriel", 303111: "Uriel", 303081: "Raphael", 303131: "UBAHA",
    /*Odious 18*/ 305721: "Nihuyvintae", 305711: "Belmervolk", 305731: "Narophirmidas", 305741: "Macutanmacar", "305751": "Papahlukruva", 305761: "Zamalvoch",
    /*Odious6 */ 305771: "Belmervolk", 305781: "Nihuyvintae",
    /*Mastery Trials*/ 305661: "Martial", 305671: "Esoteric", 305681: "Virtuosic"
};
const arcarumFights = { "Zone Elitio": { 811011: "Slithering Seductress", 811021: "Living Lightning Rod", 811031: "Eletion Drake", 811041: "Paradoxical Gate", 811051: "Death Seer", 811061: "Blazing Everwing", 811071: "Terror Trifecta", 811081: "Hundred-Armed Hulk", 811091: "Rageborn One", 811101: "Cleansing Wyrmgod", 811111: "Usurper of the Throne", 811121: "Violetflash Sovereign", 811131: "Eletion Glider", 811161: "Herald of the Devil", 811171: "Herald of the Sun", 811181: "Herald of the Star" }, "Zone Faim": { 812011: "Trident Grandmaster", 812021: "Hoarfrost Icequeen", 812031: "Oceanic Archon", 812041: "Farsea Predator", 812051: "Faymian Fortress", 812061: "Draconic Simulacrum", 812071: "Eyes of Sorrow", 812081: "Azureflame Dragon", 812091: "Mad Shearwielder", 812101: "Creeping Seashadow", 812111: "Lilywhite Paragon", 812121: "Iceberg Champion", 812131: "Faymian Gun", 812161: "Herald of Justice", 812171: "Herald of the Moon", 812181: "Herald of Death" }, "Zone Goliath": { 813011: "Vestige of Truth", 813021: "Frenzied Howler", 813031: "Bloodstained Barbarian", 813041: "Temptation's Guide", 813051: "Avatar of Avarice", 813061: "World's Veil", 813071: "Goliath Keeper", 813081: "Goliath Vanguard", 813091: "Writhing Despair", 813101: "Enshrined Behemoth", 813111: "Farseeing Darmistress", 813121: "Earthshaking Panther", 813131: "Goliath Triune", 813161: "Herald of the Hanged Man", 813171: "Herald of the Tower", 813181: "Herald of Death" }, "Zone Harbinger": { 814011: "Harbinger Hardwood", 814021: "Harbinger Simurgh", 814031: "Wildwind Conjurer/Fullthunder Conjurer", 814041: "Dirgesinger", 814051: "Vengeful Demigod", 814061: "Demanding Stormgod", 814071: "Phantasmagoric Aberration", 814081: "Dimensional Riftwalker", 814091: "Harbinger Tyrant", 814101: "Jadegleam Dragonkin", 814111: "Tempestuoud Beauty", 814121: "Majestic Goldenwing", 814131: "Harbinger Stormer", 814161: "Herald of Temperance", 814171: "Herald of Judgement", 814181: "Herald of the Star" }, "Zone Invidia": { 815011: "Infernal Hellbeast", 815021: "Spikeball", 815031: "Blushing Groom", 815041: "Unworldly Guardian", 815051: "Sword Aberration", 815061: "Deva of Wisdom", 815071: "Raging Ironsmith", 815081: "Absolute Defender", 815091: "Athena Militis", 815111: "Herald of Flame", 815121: "Herald of Light", 815131: "Xeno Ifrit Militis" }, "Zone Joculator": { 816011: "Glacial Hellbeast", 816021: "Giant Sea Plant", 816031: "Maiden of the Depths", 816041: "Bloody Soothsayer", 816051: "Nebulous One", 816061: "Dreadful Scourge", 816071: "Lady of Redemption", 816081: "Jurassic Dino", 816091: "Grani Militis", 816111: "Herald of Water", 816121: "Herald of Dark", 816131: "Xeno Cocytus Militis" }, "Zone Kalendae": { 817011: "Tainted Hellmaiden", 817021: "Watcher from Above", 817031: "Bedeviled Plague", 817041: "Hellbeast of Doom", 817051: "Ebony Executioner", 817061: "Scintillant Matter", 817071: "Mudwing of Mad Malice", 817081: "Jurassic Dino", 817091: "Baal Militis", 817111: "Herald of Earth", 817121: "Herald of Dark", 817131: "Xeno Vohu Manah Militis" }, "Zone Liber": { 818011: "Mounted Toxophilite", 818021: "Ageless Guardian Beast", 818031: "Beetle of Damnation", 818041: "Solar Princess", 818051: "Drifting Blade Demon", 818061: "Simpering Beast", 818071: "Debonair Blade", 818081: "Absolute Defender", 818091: "Garuda Militis", 818111: "Herald of Wind", 818121: "Herald of Light", 818131: "Xeno Sagittarius Militis" }, "Zone Mundus": { 819011: "Hotheaded Pincers", 819021: "Earth-Shattering Fire Demon", 819031: "High-Voltage Rock", 819041: "Princess of the Horde", 819051: "Elephant Stomping Ground", 819061: "Love Meeee", 819071: "Parasite Steve", 819081: "Tide Caller", 819091: "Proud War Princess of Dragons", 819101: "Winged Demon Cat", 819111: "Dragon in Glittering Green", 819121: "Goddess of the Wild Hunt", 819131: "The World", 819141: "Prometheus Militis", 819151: "Ca Ong Militis", 819161: "Gilgamesh Militis", 819171: "Morrigna Militis", 819181: "Herald of Fire", 819191: "Herald of Water", 819201: "Herald of Earth", 819211: "Herald of Wind", 819221: "Herald of Light", 819231: "Herald of Dark" } }
const freeQuestFights = { "Tier 1 Showdowns": { 103791: "Twin Elements", 103801: "Marcula Marius", 103811: "Medusa", 103821: "Nezha", 103831: "Apollo", 103841: "Dark Angel Olivia", 100831: "Mithra" }, "Tier 2 Showdowns": { 103851: "Prometheus", 103861: "Ca Ong", 103871: "Gilgamesh", 103881: "Morrigna", 103891: "Hector", 103901: "Anubis" }, "6 Dragon Advents": { 103441: "Wilnas", 103451: "Wamdus", 103461: "Galleon", 103471: "Ewiyar", 103481: "Lu Woh", 103491: "Fediel" }, "World Treasure Quests": { 100221: "Special Op's Request", 101121: "Scattered Cargo", 101131: "Thread tothe Fisheries", 101261: "Whiff of Danger", 101251: "Lucky Charm Hunt", 101141: "Golonzo's Battles of Old", 101271: "I Challenge You!", 102351: "Peddler in a Pinch", 101531: "Imperial Wanderer's Soul", 101651: "Next Up: A Mechanical Beast?!", 102441: "Strength and Chivalry", 102361: "Baker and the Merrymaker", 103001: "Trust-Busting Dustup", 102611: "The Mysterious Room", 102621: "The Right of Might", 102991: "A Snowy Shelter", 102291: "Here Today, Gone Golonzo", 101521: "Antiquarian Troubles", 102401: "Tycoon Trouble", 103781: "Dark Side of Indulgence", 102961: "Miscongeniality", 102491: "Playing Cat and Mouse", 103531: "Once Lost, Once Found", 103391: "House of Happiness", 104031: "A Taste of Our Journey", }, "Proud/Proud+": { 103401: "Nalhe", 103411: "Nalhe+", 103591: "Violet Knight", 103601: "Violet Knight+", 103671: "Golden Knight", 103681: "Golden Knight+", 103631: "Echidna", 103631: "Echidna+", 103701: "White Knight", 103711: "White Knight+", 103571: "Gilbert", 103581: "Gilbert+", 103751: "Cherub", 103751: "Cherub+", 104011: "Zwei", 104011: "Zwei+" } };
const specialQuestFights = { "Campaign-Exclusive Quest": { 800011: "800011", 800021: "800021", 800031: "Halloween" }, "Uncap Treasure Quests": { 400331: "Normal Fire Trial", 400341: "Hard Fire Trial", 400351: "Very Hard Fire Trial", 400361: "Normal Water Trial", 400371: "Hard Water Trial", 400381: "Very Hard Water Trial", 400391: "Normal Earth Trial", 400401: "Hard Earth Trial", 400411: "Very Hard Earth Trial", 400421: "Normal Wind Trial", 400431: "Hard Wind Trial", 400441: "Very Hard Wind Trial", 400451: "Normal Light Trial", 400461: "Hard Light Trial", 400471: "Very Hard Light Trial", 400481: "Normal Dark Trial", 400491: "Hard Dark Trial", 400501: "Very Hard Dark Trial" }, "Shiny Slime Search": { 400131: "Normal Slimes", 400141: "Hard Slimes", 400151: "Very Hard Slimes" }, "Xeno Showdown": { 500131: "Normal Ifrit", 500141: "Hard Ifrit", 500151: "Very Hard Ifrit", 500611: "Maniac Ifrit", 500051: "Normal Cocytus", 500061: "Hard Cocytus", 500071: "Very Hard Cocytus", 500621: "Maniac Cocytus", 500081: "Normal Vohu Manah", 500091: "Hard Vohu Manah", 500631: "Very Hard Vohu Manah", 500191: "Maniac Vohu Manah", 500201: "Normal Sagittarius", 500211: "Hard Sagittarius", 500221: "Very Hard Sagittarius", 500641: "Maniac Sagittarius", 500341: "Normal Ifrit", 500351: "Hard Ifrit", 500361: "Very Hard Ifrit", 500651: "Maniac Ifrit", 500501: "Normal Diablo", 500511: "Hard Diablo", 500521: "Very Hard Diablo", 500661: "Maniac Diablo" }, "Xeno Clashes": { 500811: "Extreme Xeno Ifrit Clash", 500821: "Maniac Xeno Ifrit Clash", 501201: "Extreme Xeno Cocytus Clash", 501211: "Maniac Xeno Cocytus Clash", 501031: "Extreme Xeno Vohu Manah Clash", 501041: "Maniac Xeno Vohu Manah Clash", 501141: "Extreme Xeno Sagittarius Clash", 501151: "Maniac Xeno Sagittarius Clash", 501321: "Extreme Xeno Corow Clash", 501331: "Maniac Xeno Corow Clash", 501261: "Extreme Xeno Diablo Clash", 501271: "Maniac Xeno Diablo Clash" }, "Angel Halo": { 510011: "Normal Angel Halo", 510021: "Hard Angel Halo", 510031: "Very Hard Angel Halo", 510051: "Nightmare Angel Halo" }, "Primarch Trials": { 500871: "Normal Michael", 500881: "Hard Michael", 500891: "Very Hard Michael", 500901: "Extreme Michael", 501621: "Extreme+ Michael", 500951: "Normal Gabriel", 500961: "Hard Gabriel", 500971: "Very Hard Gabriel", 500981: "Extreme Gabriel", 501641: "Extreme+ Gabriel", 500911: "Normal Uriel", 500921: "Hard Uriel", 500931: "Very Hard Uriel", 500941: "Extreme Uriel", 501631: "Extreme+ Uriel", 500991: "Normal Raphael", 501001: "Hard Raphael", 501011: "Very Hard Raphael", 501021: "Extreme Raphael", 501651: "Extreme+ Raphael" } };
const coopFights = { "Normal": { 600111: "Rabbit Be Nimble", 600141: "Buzz Step", 600241: "Windswept Locks", 600261: "The Howling Wind", 600311: "Hot Blooded", 600331: "Dog Eat Dog", 600451: "Great Balls of Fire", 600461: "Cruel World", 600611: "True Connoisseur", 600621: "What Lurks Below", 600641: "Toxicity", 600661: "Somber Serpent", 600821: "With One Look", 600741: "Point and Shoot!", 600751: "Dinner Time", 600861: "Forest of Giants" }, "Hard": { 601051: "Gale of Wings", 600951: "Talon Strike", 600961: "Acid-Burn Dragon", 601061: "The Wailing Wind", 601151: "White-Hot Temper", 601431: "Unsmothered Flame", 601161: "A Puppet's Dream", 601261: "The Sky's Ablaze", 601011: "In a Dusk Dream", 601521: "Wave of Anger", 601361: "Venomous Her", 601461: "Riptide", 601611: "Never Give Up!", 601451: "Behind the Curtain", 601561: "Lingering Scent", 601661: "Heart of Stone" }, "Very Hard": { 601711: "Corridor of Puzzles", 601721: "Sword-Slashed Stone", 601731: "Lost in the Dark", 601741: "Claw-Carved Path", 601751: "Tyrant's Bed", 601811: "Tunnels of Gloom", 601821: "Time of Judgement", 601831: "Time of Revelation", 601841: "Time of Eminence", 601911: "Guardians Plinth", 601921: "Rule of the Tundra", 601931: "Rule of the Plains", 601941: "Rule of the Twilight", 602011: "Breaking the Mold", 602021: "Amidst the Waves", 602031: "Amidst the Petals", 602041: "Amidst Severe Cliffs", 602051: "Amidst the Flames", 602111: "Throes of Sorcery", 602121: "Throes of Spears", 602131: "Throes of Wings", 602141: "Throes of Calamity", 602211: "Throes of Dark Steel", 602221: "Throes of Death" } };

const knownRaidIDs = Object.keys(raidIDs).map(i => parseInt(i));
const knownRaidNames = Object.values(raidIDs);
let topPins = {
    /*m3*/305601: [215, 600, 601], 305611: [215, 602, 603], 305631: [215, 604, 605], 305641: [215, 606, 607], 305591: [215, 608, 609], 305621: [215, 610, 611],/*bars*/301061: [20004], 303251: [20004], 305161: [20004], 303141: [20004], 305571: [215],/*revan*/305381: [215, 586], 305391: [215, 585], 305401: [215, 587], 305411: [215, 589], 305421: [215, 590], 305431: [215, 588]
};
let bottomPins = {
    /*m3*/305601: [1040516800, 1040119200, 1040713400], 305611: [1040423100, 1040317400, 1040026100], 305631: [1040119700, 1040318100, 1040916500], 305641: [1040026300, 1040619000, 1040816500], 305591: [1040516900, 1040219100, 1040916200], 305621: [1040618800, 1040916300, 1040119500],/*bars*/301061: [59, 79], 303251: [], 305161: [], 303141: [], 305571: [],/*revan*/305381: [], 305391: [], 305401: [], 305411: [], 305421: [], 305431: []
};
// Свёрнутые секции запоминаются отдельно для каждого рейда: во вкладке Favorites
// на экране сразу несколько рейдов, и свернуть сундуки у одного не значит свернуть
// их у всех остальных. Формат: { rId: { "Blue Chests": true } }, хранятся только
// свёрнутые — развёрнутое состояние это отсутствие записи
let collapsedSections = {};
const isCollapsed = (rId, title) => !!(collapsedSections[rId] && collapsedSections[rId][title]);
function setCollapsed(rId, title, value) {
    if (!collapsedSections[rId]) collapsedSections[rId] = {};
    if (value) collapsedSections[rId][title] = true;
    else delete collapsedSections[rId][title];
    if (!Object.keys(collapsedSections[rId]).length) delete collapsedSections[rId];
    chrome.storage.sync.set({ "collapsedSections": collapsedSections });
}

// Секции раскладываются по колонкам жадно — каждая уходит в самую короткую на этот
// момент. Гридом не выйдет: там высота строки равна самой высокой секции в ней,
// и под короткой секцией остаётся дыра до конца строки.
const COLUMN_GAP = 16;
const COLUMN_MIN_WIDTH = 280;
const columnHosts = [];

let currentRaid = {};
let currentRaidName = '';
let raidData;
const getCurrentRaid = () => currentRaid;
window.onload = async (e) => {
    const raidTitle = document.querySelector("#raid-title");
    const raidInfo = document.querySelector("#raid-info");
    const pinRow1 = document.querySelector("#top-span1");
    const pinRow2 = document.querySelector("#top-span2");

    // Подтягиваем свежие данные из облака при каждой перезагрузке страницы (F5) —
    // проще, чем полагаться на кнопку. Результат придёт асинхронно через
    // chrome.storage.onChanged (см. ниже) и сам перерисует текущий рейд.
    chrome.runtime.sendMessage({ type: 'SYNC_DOWNLOAD' });

    const pinContextMenu = document.querySelector("#pin-item-menu");
    const historyPopup = document.querySelector("#drop-history-popup");
    document.onclick = (e) => {
        pinContextMenu.style.display = "none";
        // Клик по самому попапу не закрывает его: внутри есть что прокручивать
        if (!historyPopup.contains(e.target)) historyPopup.style.display = "none";
    }

    await chrome.storage.local.get(null).then(r => {
        raidData = {};
        for(let k in r) {
            if (/^\d+$/.test(k)) {
                raidData[k] = r[k];
            }
        }
        const names = r["itemNames"];
        if (names && typeof names === "object") {
            itemNames = { byKind: names.byKind || {}, byType: names.byType || {}, byId: names.byId || {} };
        }
    });
    console.log("raids", raidData)

    // Пин показывается и для предмета, который в этом рейде ни разу не выпал, — но в
    // pinnedItems лежит только id, без имени и типа для картинки. Собираем их из всех
    // рейдов сразу: то, что нигде не падало, показать всё равно нечем.
    // Заполняем общий itemCatalog (объявлен выше) — из него же itemName и itemIcon
    // подставляют имя и тип записям бэкафилла, у которых их нет.
    function indexItems(data) {
        for (const rId in data) {
            for (const battleId in data[rId]) {
                const session = data[rId][battleId];
                if (!session || typeof session !== "object") continue;
                for (const key of LOOT_CHEST_KEYS) {
                    if (!Array.isArray(session[key])) continue;
                    for (const item of session[key]) {
                        const id = parseInt(item.id);
                        if (!Number.isFinite(id)) continue;
                        // Записи из бэкафилла приходят без имени — не даём такой
                        // перекрыть уже известное имя из живого перехвата
                        if (!itemCatalog[id] || (!itemCatalog[id].name && item.name)) {
                            itemCatalog[id] = { id: item.id, type: item.type, name: item.name };
                        }
                        if (!item.name || !item.type) continue;
                        const key = `${item.type}/${item.id}`;
                        if (!itemCatalogByKey[key]) itemCatalogByKey[key] = { id: item.id, type: item.type, name: item.name };
                    }
                }
            }
        }
    }
    indexItems(raidData);

    // Бои, ждущие записи: пара «рейд → квест» из входа в бой и то, что удалось
    // узнать о рейде из списка неполученных наград
    const pendingRaids = (await chrome.storage.local.get('pendingRaidQuests')).pendingRaidQuests || {};
    console.log("pending", pendingRaids);
    let pinnedItems = { top: topPins, bot: bottomPins }
    await chrome.storage.sync.get({ "pinnedItems": pinnedItems }).then(r => pinnedItems = r.pinnedItems);
    topPins = pinnedItems.top;
    bottomPins = pinnedItems.bot;
    // До этой версии пин хранился одним id, потому что предмет считался за id.
    // Под id 1 ходят и Blue Sky Crystal, и Coronation Ring, и Weapon Plus Mark,
    // поэтому теперь ключ — «папка картинки/id». Старые пины переводим один раз,
    // тип берём из уже записанного лута: то, что пинили, наверняка уже падало.
    // Для неоднозначного id может выпасть не тот предмет — тогда перепинить.
    if (migratePins(topPins) | migratePins(bottomPins)) {
        chrome.storage.sync.set({ "pinnedItems": { top: topPins, bot: bottomPins } });
    }

    function migratePins(pins) {
        let changed = false;
        for (const rId in pins) {
            if (!Array.isArray(pins[rId])) continue;
            pins[rId] = pins[rId].map(entry => {
                if (`${entry}`.includes("/")) return entry;
                changed = true;
                const known = itemCatalog[parseInt(entry)];
                return `${(known && known.type) || guessItemType(entry)}/${entry}`;
            });
        }
        return changed;
    }
    let customNames;
    await chrome.storage.sync.get({ "customNames": {} }).then(r => customNames = r.customNames);

    // Названия квестов, выученные у самой игры. Список рейдов в raidIDs — снимок
    // и отстаёт от игры: вышедший рейд попадает в него только с обновлением
    // расширения. Лут по нему пишется и так, и кнопка создаётся сама, просто
    // раньше она была подписана номером квеста.
    const learnedNames = (await chrome.storage.local.get('questNamesLearned')).questNamesLearned || {};
    const nameFor = (id) => customNames[id] || raidIDs[id] || learnedNames[id] || id;
    let favoriteRaids = [];
    await chrome.storage.sync.get({ "favoriteRaids": [] }).then(r => favoriteRaids = r.favoriteRaids);
    await chrome.storage.sync.get({ "collapsedSections": {} }).then(r => collapsedSections = r.collapsedSections);
    // До 1.3.2 это был плоский список заголовков на все рейды сразу. Значения там
    // булевы, а не объекты — по этому старые записи и отличаются; выбрасываем их,
    // иначе они так и останутся сворачивать секции всем рейдам разом
    for (const k in collapsedSections) {
        if (!collapsedSections[k] || typeof collapsedSections[k] !== "object") delete collapsedSections[k];
    }

    const btnFav = document.getElementById("btn-fav");
    const pinArea = document.getElementById("pin-area");
    const actionBar = document.getElementById("action-bar");

    document.getElementById("btn-favorites-tab").onclick = () => {
        chrome.storage.sync.set({ "lastTab": "favorites" });
        document.querySelectorAll(".raid-btn.active").forEach(b => b.classList.remove("active"));
        document.getElementById("btn-favorites-tab").classList.add("active");
        
        currentRaid = null;
        raidTitle.textContent = "Favorites";
        btnFav.style.display = "none";
        document.getElementById("btn-rename").style.display = "none";
        pinArea.style.display = "none";
        actionBar.style.display = "none";
        
        raidInfo.innerHTML = "";
        
        if (favoriteRaids.length === 0) {
            const noMsg = document.createElement("div");
            noMsg.id = "no-loot-msg";
            noMsg.textContent = "No favorite raids added.";
            raidInfo.appendChild(noMsg);
            return;
        }

        const favHost = document.createElement("div");
        favHost.className = "loot-columns";
        raidInfo.appendChild(favHost);
        const favCards = [];

        favoriteRaids.forEach(favId => {
            const card = document.createElement("div");
            card.className = "favorite-raid-card";
            
            const header = document.createElement("div");
            header.className = "favorite-raid-header";
            const displayName = nameFor(favId);
            const totalKills = raidData[favId] ? Object.keys(raidData[favId]).filter(k => k !== 'name').length : 0;
            header.innerHTML = `<span>${esc(displayName)}</span><span style="color:var(--muted);font-weight:400;">Kills: <span style="color:var(--accent)">${esc(totalKills)}</span></span>`;
            card.appendChild(header);

            const body = document.createElement("div");
            body.className = "favorite-raid-body";
            
            if (!raidData[favId] || totalKills < 1) {
                const emptyMsg = document.createElement("div");
                emptyMsg.style.color = "var(--faint)";
                emptyMsg.style.fontSize = "12px";
                emptyMsg.textContent = "No data recorded.";
                body.appendChild(emptyMsg);
            } else {
                buildRaidInfo({ ...raidData[favId], name: displayName }, body, favId, true);
            }
            card.appendChild(body);
            favCards.push({
                el: card,
                // Высота карточки — по числу строк лута; точное измерение пришлось бы
                // делать вторым проходом, а для раскладки по колонкам хватает оценки
                height: () => 46 + card.querySelectorAll(".item-row").length * 38
                    + (card.querySelector(".fav-pin-area") ? 34 : 0)
            });
        });

        layoutColumns(favHost, favCards);
        // Секции внутри карточек раскладывались, когда карточка ещё не была в DOM и её
        // ширина была неизвестна — теперь она известна
        relayoutAll();
    };

    //build Solo Fight category
    let soloFights = Object.keys(raidData).map(i => parseInt(i)).filter(raid => !knownRaidIDs.includes(raid));
    if (soloFights.length > 0) {
        const sidebar = document.querySelector("#sidebar");
        const soloGroup = document.createElement("div");
        soloGroup.className = "cat-group";
        const soloBtn = document.createElement("button");
        soloBtn.className = "cat-btn raid-category-button";
        soloBtn.innerHTML = '<span class="arrow">▶</span> Solo Fights';
        const soloChildren = document.createElement("div");
        soloChildren.className = "cat-children";

        function buildSoloCategory(catName, fightDictionary) {
            const catIDs = Object.values(fightDictionary).map(o => Object.keys(o)).flat().map(a => parseInt(a));
            const filteredSoloFights = soloFights.filter(a => catIDs.includes(parseInt(a)));
            if (filteredSoloFights.length === 0) return;
            const subBtn = document.createElement("button");
            subBtn.className = "sub-cat-btn raid-category-button";
            subBtn.innerHTML = `<span class="arrow">▶</span> ${catName}`;
            const subDiv = document.createElement("div");
            subDiv.className = "sub-cat-children";
            Object.keys(fightDictionary).forEach(z => {
                Object.keys(fightDictionary[z]).forEach(f => {
                    if (filteredSoloFights.includes(parseInt(f))) {
                        soloFights.splice(soloFights.indexOf(parseInt(f)), 1);
                        const navButton = document.createElement("button");
                        navButton.className = "raid-btn raid-button solo-quest";
                        navButton.dataset["fightId"] = f;
                        const name = customNames[f] ? customNames[f] : fightDictionary[z][f];
                        knownRaidIDs.push(parseInt(f));
                        knownRaidNames.push(name);
                        raidIDs[f] = name;
                        navButton.textContent = name;
                        subDiv.appendChild(navButton);
                    }
                });
            });
            soloChildren.appendChild(subBtn);
            soloChildren.appendChild(subDiv);
        }
        buildSoloCategory("Arcarum", arcarumFights);
        buildSoloCategory("Free Quests", freeQuestFights);
        buildSoloCategory("Special Quests", specialQuestFights);
        buildSoloCategory("Co-op Quests", coopFights);

        soloFights.forEach(fight => {
            if (Object.values(raidData[fight]).length <= 1) return;
            const navButton = document.createElement("button");
            navButton.className = "raid-btn raid-button solo-quest";
            const name = raidData[fight].name || learnedNames[fight] || fight;
            knownRaidIDs.push(parseInt(fight));
            knownRaidNames.push(name);
            raidIDs[fight] = customNames[fight] ? customNames[fight] : name;
            navButton.textContent = name;
            navButton.dataset["fightId"] = fight;
            soloChildren.appendChild(navButton);
        });
        soloGroup.appendChild(soloBtn);
        soloGroup.appendChild(soloChildren);
        sidebar.appendChild(soloGroup);
    }

    // Category dropdown toggles
    document.querySelectorAll(".cat-btn.raid-category-button").forEach(btn => {
        btn.onclick = () => {
            const children = btn.nextElementSibling;
            btn.classList.toggle("open");
            children.classList.toggle("visible");
        };
    });
    document.querySelectorAll(".sub-cat-btn.raid-category-button").forEach(btn => {
        btn.onclick = () => {
            const children = btn.nextElementSibling;
            btn.classList.toggle("open");
            children.classList.toggle("visible");
        };
    });

    let lastRaidId;
    let isFavoritesLast = false;
    await chrome.storage.sync.get("lastTab").then(r => {
        if (r.lastTab === "favorites") {
            isFavoritesLast = true;
        } else {
            lastRaidId = parseInt(r.lastTab);
        }
    });
    if (!isFavoritesLast && !knownRaidIDs.includes(lastRaidId)) lastRaidId = 301061;

    let lastRaidBtn;
    const renameBtn = document.getElementById("btn-rename");
    document.querySelectorAll(".raid-button").forEach((i) => {
        const raidID = i.dataset["fightId"];
        i.textContent = nameFor(raidID);
        i.onclick = () => {
            document.querySelectorAll(".raid-btn.active").forEach(b => b.classList.remove("active"));
            document.getElementById("btn-favorites-tab").classList.remove("active");
            i.classList.add("active");
            chrome.storage.sync.set({ "lastTab": raidID });
            currentRaid = raidID;
            currentRaidName = i.textContent;
            raidTitle.textContent = i.textContent;
            
            btnFav.style.display = "inline-block";
            renameBtn.style.display = "inline-block";
            pinArea.style.display = "flex";
            actionBar.style.display = "flex";
            
            if (favoriteRaids.includes(parseInt(raidID))) {
                btnFav.className = "fa fa-star";
                btnFav.classList.add("active");
            } else {
                btnFav.className = "fa fa-star-o";
                btnFav.classList.remove("active");
            }

            btnFav.onclick = () => {
                const rId = parseInt(currentRaid);
                if (favoriteRaids.includes(rId)) {
                    favoriteRaids = favoriteRaids.filter(id => id !== rId);
                    btnFav.className = "fa fa-star-o";
                    btnFav.classList.remove("active");
                } else {
                    favoriteRaids.push(rId);
                    btnFav.className = "fa fa-star";
                    btnFav.classList.add("active");
                }
                chrome.storage.sync.set({ "favoriteRaids": favoriteRaids });
            };
            renameBtn.onclick = () => {
                const name = prompt("Enter a new name for this fight", i.textContent);
                if (!name || name.trim() === "") {
                    delete customNames[raidID];
                    chrome.storage.sync.set({ "customNames": customNames });
                    window.location.reload();
                } else {
                    i.textContent = name;
                    currentRaidName = name;
                    raidTitle.textContent = name;
                    customNames[raidID] = name;
                    chrome.storage.sync.set({ "customNames": customNames });
                }
            };
            if (!raidData[raidID]) {
                buildRaidInfo({});
            } else {
                buildRaidInfo({ ...raidData[raidID], name: i.textContent });
            }
        };
        if (raidID == lastRaidId) lastRaidBtn = i;
    });

    // Wire up always-visible action buttons
    document.getElementById("download-button").onclick = download;
    document.getElementById("upload-button").onclick = () => document.getElementById("upload-file").click();
    document.getElementById("upload-file").addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const data = JSON.parse(ev.target.result);
                if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('bad shape');
                const rId = getCurrentRaid();
                // Импорт возможен только когда выбран конкретный рейд (числовой ID),
                // иначе данные записались бы под мусорным ключом хранилища
                if (!rId || !/^\d+$/.test(String(rId))) { alert("Select a raid first"); return; }
                if (!raidData[rId]) raidData[rId] = {};
                Object.assign(raidData[rId], data);
                chrome.storage.local.set({ [rId]: raidData[rId] }).then(() => window.location.reload());
            } catch (err) { alert("Invalid JSON file"); }
        };
        reader.readAsText(file);
    });
    document.getElementById("clear-button").onclick = () => {
        chrome.storage.local.remove(`${getCurrentRaid()}`).then(() => window.location.reload());
    };

    // ── Отладка: сбор сырого трафика игры ────────────────────────────────────
    // Временный слой под разбор истории боёв: надо увидеть, каким запросом игра
    // отдаёт «バトル履歴». Пишет все запросы подряд, поэтому по умолчанию выключен.
    const DEBUG_LOG_KEY = "debugCaptureLog";
    const dbgToggle = document.getElementById("debug-toggle");
    const dbgBody = document.getElementById("debug-body");
    const dbgCheck = document.getElementById("chk-debug-capture");
    const dbgExport = document.getElementById("btn-debug-export");
    const dbgClear = document.getElementById("btn-debug-clear");
    const dbgStats = document.getElementById("debug-stats");
    let debugLog = [];

    // Панель спрятана от пользователей; открывается по Ctrl+Shift+D, когда
    // нужно снять лог
    document.addEventListener("keydown", (e) => {
        if (!e.ctrlKey || !e.shiftKey || e.code !== "KeyD") return;
        e.preventDefault();
        const bar = document.getElementById("debug-bar");
        bar.hidden = !bar.hidden;
    });

    dbgToggle.onclick = () => {
        dbgBody.hidden = !dbgBody.hidden;
        dbgToggle.textContent = dbgBody.hidden ? "Debug ▸" : "Debug ▾";
    };

    const fmtBytes = (n) => n < 1024 ? `${n} B`
        : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB`
        : `${(n / (1024 * 1024)).toFixed(2)} MB`;

    function renderDebugStats(log) {
        debugLog = Array.isArray(log) ? log : [];
        const bytes = debugLog.length ? JSON.stringify(debugLog).length : 0;
        dbgStats.textContent = `${debugLog.length} entries · ${fmtBytes(bytes)}`;
        dbgExport.disabled = debugLog.length === 0;
        dbgClear.disabled = debugLog.length === 0;
    }

    chrome.storage.local.get([DEBUG_LOG_KEY, "debugCaptureEnabled"], (res) => {
        dbgCheck.checked = !!res.debugCaptureEnabled;
        renderDebugStats(res[DEBUG_LOG_KEY]);
    });

    // Записи копятся в фоне, пока окно открыто — без подписки счётчик замер бы
    // до переоткрытия трекера, и было бы непонятно, идёт ли запись вообще
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[DEBUG_LOG_KEY]) return;
        renderDebugStats(changes[DEBUG_LOG_KEY].newValue);
    });

    dbgCheck.onchange = () => {
        chrome.runtime.sendMessage({ type: "DEBUG_SET_CAPTURE", enabled: dbgCheck.checked }, () => {
            if (chrome.runtime.lastError) return;
        });
    };

    // Лог доходит до мегабайтов — data: URI, как в download(), на таком объёме
    // упирается в лимит длины URL, поэтому здесь Blob
    dbgExport.onclick = () => {
        const blob = new Blob([JSON.stringify({
            exportedAt: new Date().toISOString(),
            entryCount: debugLog.length,
            entries: debugLog,
        }, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `gbf-debug-capture_${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    dbgClear.onclick = () => chrome.storage.local.set({ [DEBUG_LOG_KEY]: [] });

    // ── Бэкафилл лута из истории боёв (バトル履歴) ────────────────────────────
    const backfillToggle = document.getElementById("backfill-toggle");
    const backfillBody = document.getElementById("backfill-body");
    const btnBackfillScan = document.getElementById("btn-backfill-scan");
    const btnBackfillScanFull = document.getElementById("btn-backfill-scan-full");
    const btnBackfillNames = document.getElementById("btn-backfill-names");
    const btnBackfillStop = document.getElementById("btn-backfill-stop");
    const backfillStatus = document.getElementById("backfill-status");
    const backfillUnresolved = document.getElementById("backfill-unresolved");
    const backfillProgress = document.getElementById("backfill-progress");
    const backfillFill = document.getElementById("backfill-progress-fill");
    const backfillLabel = document.getElementById("backfill-progress-label");

    // Скан идёт минутами, поэтому фон не отвечает на исходное сообщение, а пишет
    // ход работы и итог в storage.session — иначе канал закрывался бы раньше
    // конца работы и окно показывало бы «Extension error» на успешном скане.
    function applyBackfillState(state) {
        if (!state || typeof state !== "object") return;
        const running = !!state.running;
        btnBackfillScan.disabled = running;
        btnBackfillScanFull.disabled = running;
        btnBackfillNames.disabled = running;
        backfillProgress.hidden = !running;
        btnBackfillStop.hidden = !running;
        if (!running) btnBackfillStop.disabled = false;

        if (running) {
            backfillLabel.textContent = state.label || "";
            // Пока знаменателя нет (открытие экранов игры) — бегущая полоса
            const known = Number(state.total) > 1;
            backfillFill.classList.toggle("indeterminate", !known);
            backfillFill.style.width = known
                ? `${Math.min(100, Math.round(Number(state.done) / Number(state.total) * 100))}%`
                : "";
            backfillStatus.textContent = state.phase === "names" || state.phase === "items"
                ? "Looking up item names…" : "Scanning…";
            return;
        }
        if (state.result) showBackfillResult(state.result);
    }

    // Итог мог прийти, пока окно было закрыто — забираем текущее состояние
    chrome.runtime.sendMessage({ type: "BACKFILL_GET_STATE" }, (state) => {
        if (chrome.runtime.lastError) return;
        applyBackfillState(state);
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "session" || !changes.backfillState) return;
        applyBackfillState(changes.backfillState.newValue);
    });

    backfillToggle.onclick = () => {
        backfillBody.hidden = !backfillBody.hidden;
        backfillToggle.textContent = backfillBody.hidden ? "Backfill from history ▸" : "Backfill from history ▾";
    };

    // Тот же список, что уже показан в сайдбаре (известные рейды + solo-квесты) —
    // сопоставление боя из истории выбирается из уже существующих имён,
    // а не вводится вручную
    function allKnownRaidOptions() {
        const seen = new Set();
        const options = [];
        knownRaidIDs.forEach((id, i) => {
            if (seen.has(id)) return;
            seen.add(id);
            options.push({ id, name: knownRaidNames[i] });
        });
        options.sort((a, b) => a.name.localeCompare(b.name));
        return options;
    }

    // «Lu Woh (Impossible)» из истории и «Lu Woh» из таблицы — один и тот же босс,
    // отличается только приписка сложности
    const normalizeRaidName = (s) => String(s || "")
        .replace(/\s*\([^)]*\)\s*$/, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    // Сюда доходит только то, что не легло в QUEST_NAME_TO_ID (фон применяет её
    // сам). Остаётся грубая сверка с именами боссов, а она неоднозначна: «Lu Woh»
    // это и рейд шести драконов (305231), и Advent из free quests (103481).
    // Поэтому подставляем догадку, но применяет её человек кнопкой OK.
    function guessRaidMatches(chapterName, options) {
        // На случай, если таблица знает имя, а фон её почему-то не применил
        const exact = QUEST_NAME_TO_ID[chapterName];
        if (exact) {
            const hit = options.find(o => String(o.id) === String(exact));
            if (hit) return [hit];
        }
        const target = normalizeRaidName(chapterName);
        if (!target) return [];
        return options.filter(o => normalizeRaidName(o.name) === target);
    }

    function renderBackfillUnresolved(groups) {
        backfillUnresolved.innerHTML = "";
        if (!Array.isArray(groups) || !groups.length) return;
        const options = allKnownRaidOptions();
        groups.forEach(g => {
            const row = document.createElement("div");
            row.className = "backfill-group";

            const label = document.createElement("span");
            label.className = "backfill-group-name";
            label.textContent = g.chapterName || `Boss ${g.bossImage}`;
            row.appendChild(label);

            const count = document.createElement("span");
            count.className = "backfill-group-count";
            count.textContent = `${g.count} battle${g.count === 1 ? "" : "s"}`;
            row.appendChild(count);

            const select = document.createElement("select");
            const blank = document.createElement("option");
            blank.value = "";
            blank.textContent = "Match to raid…";
            select.appendChild(blank);
            options.forEach(o => {
                const opt = document.createElement("option");
                opt.value = o.id;
                opt.textContent = o.name;
                select.appendChild(opt);
            });

            const matches = guessRaidMatches(g.chapterName, options);
            if (matches.length) select.value = matches[0].id;
            row.appendChild(select);

            // Несколько кандидатов с одинаковым именем — предупреждаем, что
            // подставленный вариант надо проверить, а не жать OK вслепую
            if (matches.length > 1) {
                const warn = document.createElement("span");
                warn.className = "backfill-group-count";
                warn.textContent = `${matches.length} same-named raids — check`;
                row.appendChild(warn);
            }

            const okBtn = document.createElement("button");
            okBtn.className = "action-btn";
            okBtn.textContent = "OK";
            const skipBtn = document.createElement("button");
            skipBtn.className = "action-btn";
            skipBtn.textContent = "Skip";

            // Загрузка боёв идёт в фоне и о себе доложит сама, поэтому строку
            // убираем сразу — ответ здесь лишь подтверждает, что работа принята
            const send = (msg) => {
                select.disabled = true;
                okBtn.disabled = true;
                skipBtn.disabled = true;
                chrome.runtime.sendMessage(msg, (res) => {
                    if (chrome.runtime.lastError || (res && res.busy)) {
                        select.disabled = false;
                        okBtn.disabled = false;
                        skipBtn.disabled = false;
                        if (res && res.busy) backfillStatus.textContent = "A scan is already running…";
                        return;
                    }
                    row.remove();
                });
            };

            okBtn.disabled = !select.value;
            select.onchange = () => { okBtn.disabled = !select.value; };

            okBtn.onclick = () => {
                if (!select.value) return;
                send({ type: "BACKFILL_MAP", bossImage: g.bossImage, questId: select.value });
            };
            row.appendChild(okBtn);

            skipBtn.onclick = () => send({ type: "BACKFILL_MAP", bossImage: g.bossImage, skip: true });
            row.appendChild(skipBtn);

            backfillUnresolved.appendChild(row);
        });
    }

    // Сколько подписей чинил проход по именам. Отдельной кнопкой это весь итог,
    // после скана — хвост к его строке
    function nameResultText(n, stopped) {
        if (!n) return "";
        // Вид предмета есть только у записей нового разбора: у старых спрашивать
        // нечем, и такие подписи чинит уже пересканирование, а не эта кнопка
        const old = n.noKind ? ` ${n.noKind} older entr${n.noKind === 1 ? "y has" : "ies have"} no item kind — rescan those battles.` : "";
        if (!n.unknown) return old;
        const left = n.unknown - n.learned;
        return ` Named ${n.learned} of ${n.unknown} unnamed item${n.unknown === 1 ? "" : "s"}.`
            + (stopped ? " Stopped." : left ? ` ${left} the game did not name.` : "") + old;
    }

    function showBackfillResult(res) {
        if (!res) return;
        if (res.error) { backfillStatus.textContent = res.error; return; }

        // Итог починки имён — ни страниц, ни импорта в нём нет
        if (res.pagesScanned === undefined && res.names) {
            backfillStatus.textContent = nameResultText(res.names, res.stopped).trim()
                || "Every recorded item already has a name.";
            return;
        }
        // Автозапуск при старте браузера, которому не нашлось работы: молчим,
        // иначе он затирал бы итог последнего скана
        if (res.auto) return;

        // Итог сопоставления босса (кнопка OK) — у него нет страниц
        if (res.pagesScanned === undefined) {
            const rest = res.stopped ? " Stopped — the rest comes in with the next scan." : "";
            backfillStatus.textContent = (res.imported
                ? `Imported ${res.imported} more battle${res.imported === 1 ? "" : "s"}.`
                : "Mapped — no new loot found.") + rest;
            return;
        }

        const range = res.pagesScanned
            ? `pages ${res.fromPage}–${res.toPage}${res.totalPages ? ` of ${res.totalPages}` : ""}`
            : "no pages";
        // В полном режиме позиция курсора видна в статусе: без неё непонятно,
        // почему следующий скан начинается не с начала истории
        let tail = "";
        if (res.stopped) tail = " Stopped — the next full scan continues from this page.";
        else if (res.hitKnown) tail = " Reached battles already recorded.";
        else if (res.wrapped) tail = res.full
            ? " Reached the end of your history — next full scan starts over."
            : " Reached the end of your history.";
        else if (res.full) tail = " Click “Scan all history” again to continue further back.";
        const learned = res.autoMapped
            ? ` Matched ${res.autoMapped} boss${res.autoMapped === 1 ? "" : "es"} from battles you already track.`
            : "";
        backfillStatus.textContent = `Scanned ${range}, imported ${res.imported} battle${res.imported === 1 ? "" : "s"}.${learned}${tail}`
            + nameResultText(res.names, res.stopped);
        renderBackfillUnresolved(res.unresolved);
    }

    function runBackfillScan(mode) {
        backfillStatus.textContent = "Scanning…";
        chrome.runtime.sendMessage({ type: "BACKFILL_SCAN", mode }, (res) => {
            if (chrome.runtime.lastError) {
                backfillStatus.textContent = "Could not reach the extension — reload it and try again.";
                return;
            }
            if (res && res.busy) backfillStatus.textContent = "A scan is already running…";
        });
    }

    btnBackfillScan.onclick = () => runBackfillScan("recent");
    btnBackfillScanFull.onclick = () => runBackfillScan("full");

    btnBackfillNames.onclick = () => {
        backfillStatus.textContent = "Looking up item names…";
        chrome.runtime.sendMessage({ type: "BACKFILL_NAMES" }, (res) => {
            if (chrome.runtime.lastError) {
                backfillStatus.textContent = "Could not reach the extension — reload it and try again.";
                return;
            }
            if (res && res.busy) backfillStatus.textContent = "A scan is already running…";
        });
    };

    // Флаг читается между запросами, поэтому останавливается скан не мгновенно —
    // гасим кнопку сразу, чтобы по ней не жали второй раз
    btnBackfillStop.onclick = () => {
        btnBackfillStop.disabled = true;
        backfillStatus.textContent = "Stopping…";
        chrome.runtime.sendMessage({ type: "BACKFILL_STOP" }, () => {
            if (chrome.runtime.lastError) btnBackfillStop.disabled = false;
        });
    };

    if (isFavoritesLast) {
        document.getElementById("btn-favorites-tab").dispatchEvent(new Event("click"));
    } else if (lastRaidBtn) {
        lastRaidBtn.dispatchEvent(new Event("click"));
    }

    // Имя в записи боя не хранится — трекер подставляет его при отрисовке из
    // справочников. В выгрузке подставлять некому, поэтому у лута из истории в
    // файле оставались одни номера; проставляем имена прямо в дамп.
    function withItemNames(raid) {
        const out = {};
        for (const k in raid) {
            const session = raid[k];
            if (!session || typeof session !== "object") { out[k] = session; continue; }
            const copy = { ...session };
            for (const chestKey of LOOT_CHEST_KEYS) {
                if (!Array.isArray(copy[chestKey])) continue;
                copy[chestKey] = copy[chestKey].map(item =>
                    item.name ? item : { ...item, name: itemName(item) });
            }
            out[k] = copy;
        }
        return out;
    }

    function download(e) {
        console.log("raid", getCurrentRaid())
        console.log("raidData", raidData);
        let json = "data:text/json;charset=utf-8,"
            + encodeURIComponent(JSON.stringify(withItemNames(raidData[getCurrentRaid()])));

        var link = document.createElement("a");
        link.setAttribute("href", json);
        link.setAttribute("download", "my_data.json");
        document.body.appendChild(link);
        link.click();
    }

    function buildRaidInfo(result, container = raidInfo, rId = getCurrentRaid(), isFav = false) {
        delete result.name;
        if (!isFav) {
            container.innerHTML = "";
            pinRow1.innerHTML = "";
            pinRow2.innerHTML = "";
        }

        // Ключи — id боёв, они растут со временем, так что сортировка по возрастанию
        // даёт хронологию: без неё не посчитать, сколько килов назад упал предмет
        const battles = Object.keys(result).filter(k => /^\d+$/.test(k)).sort((a, b) => a - b);

        if (battles.length < 1) {
            if (!isFav) {
                const noLootMsg = document.createElement("div");
                noLootMsg.id = "no-loot-msg";
                noLootMsg.textContent = "No recorded data for this raid";
                container.appendChild(noLootMsg);
                renderPins({ rId, stats: {}, chestTotals: {}, totalKills: 0 }, pinRow1, pinRow2);
            }
        } else {
            const totalKills = battles.length;
            const { stats, chestTotals } = computeItemStats(result, battles);
            const pinCtx = { rId, stats, chestTotals, totalKills };

            if (!isFav) {
                const killCount = document.createElement("div");
                killCount.className = "kill-count";
                killCount.innerHTML = `Kills: <span>${totalKills}</span>`;
                container.appendChild(killCount);
                renderPins(pinCtx, pinRow1, pinRow2);
            } else {
                const favPins = buildFavPinArea(pinCtx);
                if (favPins) container.appendChild(favPins);
            }

            const chestData = {
                woodChests: [], silverChests: [], goldChests: [],
                redChests: [], blueChests: [], purpleChests: [],
                greenChests: [], artifacts: []
            };
            battles.forEach(k => {
                const session = result[k];
                if (session[1]) chestData.woodChests.push(session[1]);
                if (session[2]) chestData.silverChests.push(session[2]);
                if (session[3]) chestData.goldChests.push(session[3]);
                if (session[4]) chestData.redChests.push(session[4]);
                if (session[11]) chestData.blueChests.push(session[11]);
                if (session[13]) chestData.purpleChests.push(session[13]);
                if (session[16]) chestData.greenChests.push(session[16]);
                if (session[90]) chestData.artifacts.push(session[90]);
            });
            // pinCtx несёт stats и chestTotals — из них строки предметов берут
            // историю дропов, без него populateChests падал на ctx.stats
            displayLoot(chestData, container, totalKills, rId, pinCtx);
        }
    }

    // Сводка по каждому предмету рейда. Считаем не по килам, а по сундукам: килы, в
    // которых нужный сундук вообще не выпал, к шансу предмета отношения не имеют.
    // Для каждого типа сундука — сколько раз предмет из него выпал и на каком по счёту
    // сундуке это было в последний раз.
    function computeItemStats(result, battles) {
        const stats = {};
        const chestTotals = {};
        battles.forEach(k => {
            const session = result[k];
            if (!session || typeof session !== "object") return;
            LOOT_CHEST_KEYS.forEach(chestKey => {
                if (!Array.isArray(session[chestKey])) return;
                chestTotals[chestKey] = (chestTotals[chestKey] || 0) + 1;
                const seen = new Set();
                session[chestKey].forEach(item => {
                    if (!Number.isFinite(parseInt(item.id))) return;
                    const key = itemKey(item);
                    if (!stats[key]) {
                        stats[key] = { id: item.id, type: item.type, kind: item.kind, name: item.name, count: 0, byChest: {} };
                    }
                    if (!stats[key].byChest[chestKey]) stats[key].byChest[chestKey] = { count: 0, drops: 0, at: [] };
                    const perChest = stats[key].byChest[chestKey];
                    const n = parseInt(item.count) || 0;
                    stats[key].count += n;
                    perChest.count += n;
                    // Один и тот же предмет может лежать в сундуке несколькими стопками
                    if (!seen.has(key)) {
                        seen.add(key);
                        perChest.drops++;
                        // Номер сундука, в котором предмет выпал. Раньше хранился только
                        // последний — и «сколько назад упал» был единственным, что о
                        // предмете можно было спросить. Весь ряд даёт ещё и промежутки
                        // между дропами, а по ним видно, обычная это засуха или нет.
                        perChest.at.push(chestTotals[chestKey]);
                    }
                });
            });
        });
        return { stats, chestTotals };
    }

    // Всплывающая история для пина: в самой плашке места нет, а разворачивать её
    // как строку сундука некуда — пины лежат в одну линию
    function showDropHistory(e, item, st, ctx) {
        e.preventDefault();
        e.stopPropagation(); // иначе document.onclick закроет попап тем же кликом
        pinContextMenu.style.display = "none";
        const chestKey = st ? primaryChest(st, ctx.chestTotals) : null;
        const chest = chestKey === null ? null : CHEST_META[chestKey];
        const opened = chestKey === null ? ctx.totalKills : ctx.chestTotals[chestKey];

        historyPopup.innerHTML = "";
        const title = document.createElement("div");
        title.className = "popup-title";
        title.textContent = itemLabel(item);
        historyPopup.appendChild(title);
        historyPopup.appendChild(buildDropHistory(
            chestKey === null ? null : st.byChest[chestKey], opened, chest ? chest.label : "kills"));

        // Показываем до замера размеров, иначе offsetWidth нулевой
        historyPopup.style.display = "block";
        historyPopup.style.left = `${Math.max(4, Math.min(e.clientX, window.innerWidth - historyPopup.offsetWidth - 8))}px`;
        historyPopup.style.top = `${Math.max(4, Math.min(e.clientY, window.innerHeight - historyPopup.offsetHeight - 8))}px`;
    }

    function displayLoot(data, container, totalKills, rId, ctx) {
        const sections = [];
        // Ключ сундука нужен строкам предметов: история дропов считается внутри
        // одного типа сундука, между типами промежутки несопоставимы
        const addChests = (title, chestKey, chests) => {
            if (chests && chests.length > 0) {
                sections.push(populateChests(title, chestKey, processLoot(chests), chests.length, totalKills, rId, ctx));
            }
        };

        addChests("Blue Chests", 11, data.blueChests);
        addChests("Green Chests", 16, data.greenChests);
        addChests("Purple Chests", 13, data.purpleChests);
        addChests("Red Chests", 4, data.redChests);
        addChests("Gold Chests", 3, data.goldChests);
        addChests("Silver Chests", 2, data.silverChests);
        addChests("Wood Chests", 1, data.woodChests);
        if (data.artifacts && data.artifacts.length > 0) {
            sections.push(processArtifacts(data.artifacts, rId));
        }

        const host = document.createElement("div");
        host.className = "loot-columns";
        container.appendChild(host);
        layoutColumns(host, sections);
    }

    function processLoot(chests) {
        const lootMap = new Map();
        chests.forEach(chest => {
            chest.forEach(item => {
                const key = itemKey(item);
                if (!lootMap.has(key)) {
                    lootMap.set(key, { ...item, count: 0, drops: {} });
                }
                lootMap.get(key).count++;
                if (!lootMap.get(key).drops[item.count]) lootMap.get(key).drops[item.count] = 0;
                lootMap.get(key).drops[item.count]++;
            });
        });
        return Array.from(lootMap.values());
    }

    function processArtifacts(artifacts, rId) {
        const artis = {};
        let count = 0;
        artifacts.forEach(artifact => {
            if (Array.isArray(artifact)) artifact = artifact[0];
            let element, type;
            [type, element] = artifact.details.split(":");
            if (!artis[element]) artis[element] = {};
            if (!artis[element][type]) artis[element][type] = 0;
            artis[element][type]++;
            count++;
        });

        const section = document.createElement("div");
        section.className = "loot-section" + (isCollapsed(rId, "Artifacts") ? " collapsed" : "");
        const title = document.createElement("div");
        title.className = "loot-section-title";
        title.innerHTML = `<span class="fa fa-caret-down section-collapse-arrow"></span>Artifacts <span class="count-badge">${artifacts.length}</span>`;
        title.onclick = () => {
            section.classList.toggle("collapsed");
            setCollapsed(rId, "Artifacts", section.classList.contains("collapsed"));
            relayoutAll();
        };
        section.appendChild(title);

        const body = document.createElement("div");
        body.className = "loot-section-body";

        for (let element in artis) {
            const row = document.createElement("div");
            row.className = "item-row";
            const img = gbfElement(element);
            const eleCount = Object.keys(artis[element]).map(i => artis[element][i]).reduce((acc, n) => acc + n);
            row.innerHTML = `<img class="item-img" src="${esc(img || '')}" style="width:40px;height:auto;">
                <span class="item-name">${esc(element)}</span>
                <span class="item-count">x${esc(eleCount)}</span>
                <span class="item-pct">${(eleCount / count * 100).toFixed(1)}%</span>`;
            body.appendChild(row);
        }
        section.appendChild(body);
        const rows = Object.keys(artis).length;
        return { el: section, height: () => 26 + (isCollapsed(rId, "Artifacts") ? 0 : rows * 46) };
    }

    function populateChests(title, chestKey, loot, drops, totalKills, rId, ctx) {
        const dropRate = (drops / totalKills * 100).toFixed(1);

        const section = document.createElement("div");
        section.className = "loot-section" + (isCollapsed(rId, title) ? " collapsed" : "");
        const secTitle = document.createElement("div");
        secTitle.className = "loot-section-title";
        secTitle.innerHTML = `<span class="fa fa-caret-down section-collapse-arrow"></span>${title} <span class="count-badge">${drops} &mdash; ${dropRate}%</span>`;
        secTitle.onclick = () => {
            section.classList.toggle("collapsed");
            setCollapsed(rId, title, section.classList.contains("collapsed"));
            relayoutAll();
        };
        section.appendChild(secTitle);

        const body = document.createElement("div");
        body.className = "loot-section-body";

        loot.forEach(item => item.percentage = ((item.count / drops) * 100).toFixed(2));
        loot.sort((a, b) => b.percentage - a.percentage).forEach(item => {
            const img = itemIcon(item);
            const itemCount = Object.keys(item.drops).map(i => i * item.drops[i]).reduce((acc, n) => acc + parseInt(n), 0);
            const hasSizes = Object.keys(item.drops).length > 1;
            // История дропов есть у всего, что вообще падало, — раскрывается теперь
            // и то, что раньше не раскрывалось (одна стопка, но пять находок)
            const perChest = (ctx.stats[itemKey(item)] || {}).byChest;
            const history = perChest && perChest[chestKey];
            const expandable = hasSizes || !!(history && history.at.length);

            const row = document.createElement("div");
            row.className = "item-row" + (expandable ? " has-details" : "");
            row.innerHTML = `<img class="item-img" src="${esc(img)}" title="${esc(itemLabel(item))}">
                <span class="item-name" title="${esc(itemLabel(item))}">${esc(itemLabel(item))}</span>
                <span class="item-count">x${esc(itemCount)}</span>
                <span class="item-pct">${esc(item.percentage)}%</span>
                ${expandable ? '<span class="item-expand fa fa-caret-right"></span>' : ''}`;

            if (expandable) {
                const details = document.createElement("div");
                details.className = "item-details";
                if (history && history.at.length) {
                    details.appendChild(buildDropHistory(history, drops, CHEST_META[chestKey].label));
                }
                if (hasSizes) {
                    const sizes = document.createElement("div");
                    sizes.className = "detail-sizes";
                    sizes.innerHTML = Object.keys(item.drops).map(drop =>
                        `<div class="detail-row"><span>x${esc(drop)}</span><span>${esc(item.drops[drop])} &mdash; ${(item.drops[drop] / drops * 100).toFixed(2)}%</span></div>`
                    ).join("");
                    details.appendChild(sizes);
                }
                row.onclick = () => {
                    row.classList.toggle("open");
                    details.classList.toggle("visible");
                    relayoutAll(); // раскрытая история меняет высоту колонки
                };
                body.appendChild(row);
                body.appendChild(details);
            } else {
                body.appendChild(row);
            }
            row.oncontextmenu = (e) => pinItemContextMenu(e, item, rId);
        });
        section.appendChild(body);
        const rows = loot.length;
        // Пока секция в документе, меряем её по-настоящему: раскрытая история
        // выше строки в разы, и на глазок колонки разъезжались бы
        return {
            el: section,
            height: () => section.isConnected ? section.offsetHeight : 26 + (isCollapsed(rId, title) ? 0 : rows * 38),
        };
    }

    function layoutColumns(host, items) {
        host._lootItems = items;
        if (!columnHosts.includes(host)) columnHosts.push(host);

        const width = host.clientWidth || (host.parentElement ? host.parentElement.clientWidth : 0);
        const fit = Math.floor((width + COLUMN_GAP) / (COLUMN_MIN_WIDTH + COLUMN_GAP));
        const count = Math.max(1, Math.min(items.length || 1, fit || 1));

        host.innerHTML = "";
        const cols = [];
        const heights = [];
        for (let i = 0; i < count; i++) {
            const col = document.createElement("div");
            col.className = "loot-col";
            host.appendChild(col);
            cols.push(col);
            heights.push(0);
        }
        items.forEach(item => {
            let shortest = 0;
            for (let i = 1; i < count; i++) {
                if (heights[i] < heights[shortest]) shortest = i;
            }
            cols[shortest].appendChild(item.el);
            heights[shortest] += item.height() + COLUMN_GAP;
        });
    }

    function relayoutAll() {
        for (let i = columnHosts.length - 1; i >= 0; i--) {
            const host = columnHosts[i];
            if (!host.isConnected) {
                columnHosts.splice(i, 1);
                continue;
            }
            layoutColumns(host, host._lootItems);
        }
    }

    let lastContentWidth = 0;
    new ResizeObserver(() => {
        const width = document.getElementById("loot-content").clientWidth;
        if (width === lastContentWidth) return;
        lastContentWidth = width;
        relayoutAll();
    }).observe(document.getElementById("loot-content"));

    function pinItemContextMenu(e, item, rId) {
        e.preventDefault();
        e.stopPropagation();
        const itemId = itemKey(item);

        pinContextMenu.style.display = "block";
        pinContextMenu.style.left = `${e.clientX}px`;
        pinContextMenu.style.top = `${e.clientY}px`;

        const topPinButton = pinContextMenu.querySelector("button");
        const botPinButton = pinContextMenu.querySelector("button:nth-of-type(2)");

        const savePins = () => {
            chrome.storage.sync.set({ "pinnedItems": { top: topPins, bot: bottomPins } });
            rerender();
        };
        const toggle = (pins, button, label) => {
            if (pins[rId] && pins[rId].includes(itemId)) {
                button.innerHTML = `Unpin from ${label}`;
                button.onclick = () => {
                    pins[rId] = pins[rId].filter(i => i != itemId);
                    savePins();
                };
            } else {
                button.innerHTML = `Pin to ${label}`;
                button.onclick = () => {
                    if (!pins[rId]) pins[rId] = [];
                    pins[rId].push(itemId);
                    savePins();
                };
            }
        };
        toggle(topPins, topPinButton, "row 1");
        toggle(bottomPins, botPinButton, "row 2");
    }

    // Перерисовать текущий экран целиком: у пинов есть счётчик «сколько килов назад»,
    // и держать его в актуальном виде точечными вставками чипов уже не выйдет
    function rerender() {
        const rId = getCurrentRaid();
        if (rId) {
            buildRaidInfo(raidData[rId] ? { ...raidData[rId], name: currentRaidName } : {});
        } else {
            document.getElementById("btn-favorites-tab").dispatchEvent(new Event("click"));
        }
    }

    function renderPins(ctx, row1, row2) {
        [[topPins, row1], [bottomPins, row2]].forEach(([pins, row]) => {
            row.innerHTML = "";
            (pins[ctx.rId] || []).forEach(id => row.appendChild(createPinnedItemSpan(id, ctx)));
            // Пустой ряд иначе занимает высоту и раздвигает шапку ни за чем
            row.style.display = row.children.length ? "flex" : "none";
        });
        if (row1 === pinRow1) {
            pinArea.style.display = (row1.children.length || row2.children.length) ? "flex" : "none";
        }
    }

    function buildFavPinArea(ctx) {
        if (!(topPins[ctx.rId] || []).length && !(bottomPins[ctx.rId] || []).length) return null;
        const area = document.createElement("div");
        area.className = "fav-pin-area";
        const row1 = document.createElement("div");
        row1.className = "pin-row";
        const row2 = document.createElement("div");
        row2.className = "pin-row";
        area.appendChild(row1);
        area.appendChild(row2);
        renderPins(ctx, row1, row2);
        return area;
    }

    // Предмет может падать из нескольких типов сундуков (Hollow Key — из синего, красного
    // и золотого). Считаем «его» тот, откуда он выпадал чаще; при равенстве — тот, что
    // выпадает реже: он и есть узкое место
    function primaryChest(st, chestTotals) {
        let key = null;
        for (const k in st.byChest) {
            if (key === null) { key = k; continue; }
            const a = st.byChest[k], b = st.byChest[key];
            if (a.drops > b.drops || (a.drops === b.drops && chestTotals[k] < chestTotals[key])) key = k;
        }
        return key;
    }

    function createPinnedItemSpan(itemId, ctx) {
        const st = ctx.stats[itemId];
        // Предмет мог ни разу не выпасть в этом рейде — тогда имя и тип берём из общего
        // каталога, иначе пин молча исчезал бы, хотя «x0 за 419 синих сундуков» и есть
        // тот ответ, ради которого его пинили
        const item = st || itemCatalogByKey[itemId] || itemFromKey(itemId);
        const chestKey = st ? primaryChest(st, ctx.chestTotals) : null;
        const chest = chestKey === null ? null : CHEST_META[chestKey];
        const perChest = chestKey === null ? null : st.byChest[chestKey];
        const opened = chestKey === null ? ctx.totalKills : ctx.chestTotals[chestKey];
        const drops = perChest ? perChest.drops : 0;
        const since = perChest ? opened - lastDropAt(perChest) : opened;
        const unit = chest ? chest.label : "kills";

        const el = document.createElement("div");
        el.className = "pin-item" + (drops ? "" : " pin-empty");
        el.id = `i-${itemId}`.replace(/\//g, "-"); // в ключе есть «/», в id элемента ему не место
        if (drops) {
            const perDrop = opened / drops;
            // Хвост промежутков прямо в подсказке: обычно только он и нужен, а за
            // полной историей — клик
            const tail = dropGaps(perChest).slice(-5).join(" · ");
            el.title = `${itemLabel(item)} — x${st.count} total · dropped from ${drops} of ${opened} ${unit}`
                + ` (1 per ${perDrop.toFixed(1)}) · last drop ${since} ${unit} ago`
                + `\nlast gaps: ${tail} · now ${since} — click for all`;
            // Засуха вдвое длиннее обычного интервала — стоит подсветить
            if (since > perDrop * 2) el.classList.add("pin-dry");
        } else {
            el.title = `${itemLabel(item)} — never dropped in ${opened} ${unit}`;
        }
        el.innerHTML = `<img src="${esc(itemIcon(item))}"> <span class="pin-count">x${esc(st ? st.count : 0)}</span>
            <span class="pin-since">${chest && chest.icon ? `<img src="${esc(chest.icon)}">` : ""}${esc(since)}</span>`;
        el.oncontextmenu = (e) => pinItemContextMenu(e, item, ctx.rId);
        el.onclick = (e) => showDropHistory(e, item, st, ctx);
        return el;
    }

    // Перерисовка по одному пришедшему имени — фон узнаёт их по одному, раз в
    // секунду с небольшим, и каждое имя дёргало бы весь экран. Ждём, пока поток
    // имён прекратится, и рисуем один раз.
    let namesRedrawTimer = null;
    function redrawAfterNames() {
        clearTimeout(namesRedrawTimer);
        namesRedrawTimer = setTimeout(() => {
            const rId = getCurrentRaid();
            // null — открыты Favorites; иначе перерисовываем только тот рейд, по
            // которому есть данные (до выбора вкладки currentRaid не рейд, а {})
            if (rId === null) document.getElementById("btn-favorites-tab").dispatchEvent(new Event("click"));
            else if (rId && raidData[rId]) buildRaidInfo({ ...raidData[rId], name: currentRaidName });
        }, 1500);
    }

    // Автоматически обновляем UI при появлении новых данных из игры
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;

        let shouldUpdateFavorites = false;
        const currentRaidId = getCurrentRaid();

        // Справочник имён приходит от фона по ходу скана — подхватываем сразу,
        // чтобы подписи появлялись, пока он идёт
        if (changes.itemNames && changes.itemNames.newValue) {
            const n = changes.itemNames.newValue;
            itemNames = { byKind: n.byKind || {}, byType: n.byType || {}, byId: n.byId || {} };
            redrawAfterNames();
        }

        for (let k in changes) {
            if (/^\d+$/.test(k)) {
                raidData[k] = changes[k].newValue || {};
                if (favoriteRaids.includes(parseInt(k))) {
                    shouldUpdateFavorites = true;
                }
            }
        }
        indexItems(raidData);

        if (currentRaidId && changes[currentRaidId]) {
            buildRaidInfo({ ...raidData[currentRaidId], name: currentRaidName });
        } else if (!currentRaidId && shouldUpdateFavorites) {
            // Re-trigger the favorites tab logic to rebuild the view
            document.getElementById("btn-favorites-tab").dispatchEvent(new Event("click"));
        }
    });
}
