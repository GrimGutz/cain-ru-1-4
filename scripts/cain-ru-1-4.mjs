import { SIN_OVERRIDES } from "../data/sins.mjs";
import { TRANSLATION_FILES } from "../data/files.mjs";
import { NEW_SINS } from "../data/new-sins.mjs";
import { AGENDA_ABILITIES } from "../data/agenda-abilities.mjs";

const MODULE_ID = "cain-ru-1-4";
const PACK_ID = `${MODULE_ID}.harpocrates-3-1`;

// cain-ru builds its translation index in the "setup" hook; everything below must be in place before that.
globalThis.CONFIG ??= {};
CONFIG.CAIN_RU ??= {};
(CONFIG.CAIN_RU.extraSources ??= []).push({
  path: `modules/${MODULE_ID}/compendium/cain`,
  files: TRANSLATION_FILES
});
CONFIG.CAIN_RU.sinDossierOverrides = { ...(CONFIG.CAIN_RU.sinDossierOverrides ?? {}), ...SIN_OVERRIDES };
CONFIG.CAIN_RU.textOverrides = {
  ...(CONFIG.CAIN_RU.textOverrides ?? {}),
  // Strictures: "ignore for one roll by taking 2 nonlethal stress" (Games for Freaks, Virtues).
  "You must follow these strictures while attempting to increase your bond level. Breaking a stricture costs": "Соблюдайте эти обеты, чтобы повышать уровень связи. Обет можно нарушить на один бросок, получив",
  "1d3 stress": "2 нелетального стресса",
  "Rules that must be followed while bonding with this virtue. Breaking a stricture costs 1d3 stress.": "Правила, которым нужно следовать при связи с этой добродетелью. Обет можно нарушить на один бросок, получив 2 нелетального стресса.",
  "are rules that must be followed while bonding. Breaking them costs 1d3 stress.": "нужно соблюдать, пока вы связаны с добродетелью. Обет можно нарушить на один бросок, получив 2 нелетального стресса.",
  // The hunt tracker prints the raw sin type.
  "spider": "паук",
  "butcher": "мясник"
};

function isCain() {
  return game.system?.id === "cain";
}

Hooks.once("babele.init", (babele) => {
  if (!isCain()) return;
  babele.register({ module: MODULE_ID, lang: "ru", dir: "compendium/cain" });
});

// Harpocrates 3.1 content lives in this module's pack. The CAIN system finds agendas, virtues, blasphemy powers,
// domains and afflictions only among world items and links them by world ids, so the pack is imported with its ids kept.
const ROOT_FOLDER_ID = "cainRu14Harp31Fd";

async function ensureWorldFolders(pack) {
  if (!game.folders.get(ROOT_FOLDER_ID)) {
    await Folder.create({ _id: ROOT_FOLDER_ID, name: "Досье Харпократа 3.1", type: "Item", sorting: "a" }, { keepId: true });
  }
  const packFolders = Array.from(pack.folders ?? []).sort((a, b) => a.ancestors.length - b.ancestors.length);
  for (const folder of packFolders) {
    if (game.folders.get(folder.id)) continue;
    const data = folder.toObject();
    data.folder = data.folder ?? ROOT_FOLDER_ID;
    await Folder.create(data, { keepId: true });
  }
}

async function importDossierToWorld({ quiet = false } = {}) {
  if (!game.user?.isGM) return;
  const pack = game.packs.get(PACK_ID);
  if (!pack) {
    ui.notifications.error("CAIN RU 1.4 | Библиотека «Досье Харпократа 3.1» не найдена.");
    return;
  }

  await ensureWorldFolders(pack);
  const documents = await pack.getDocuments();
  const toCreate = [];
  for (const document of documents) {
    if (game.items.get(document.id)) continue;
    const data = game.items.fromCompendium(document, { keepId: true });
    data.folder = document.folder?.id ?? ROOT_FOLDER_ID;
    toCreate.push(data);
  }
  if (toCreate.length) await Item.createDocuments(toCreate, { keepId: true });

  let linked = 0;
  const missingBlasphemies = new Set();
  for (const document of documents) {
    const blasphemyId = document.getFlag(MODULE_ID, "blasphemyId");
    if (!blasphemyId) continue;
    const blasphemy = game.items.get(blasphemyId);
    if (!blasphemy) {
      missingBlasphemies.add(document.system?.blasphemyType ?? document.name);
      continue;
    }
    const powers = blasphemy.system?.powers ?? [];
    if (!powers.includes(document.id)) {
      await blasphemy.update({ "system.powers": [...powers, document.id] });
      linked += 1;
    }
  }

  const agendas = await updateWorldAgendas();
  if (toCreate.length || linked || agendas || !quiet) {
    ui.notifications.info(`CAIN RU 1.4 | Досье Харпократа 3.1: добавлено предметов ${toCreate.length}, новых сил привязано к богохульствам ${linked}, подходов приведено к книге ${agendas}.`);
  }
  if (missingBlasphemies.size) {
    ui.notifications.warn(`CAIN RU 1.4 | Не найдены богохульства в мире: ${Array.from(missingBlasphemies).join(", ")}. Импортируйте библиотеку «Хоумбрю» системы с сохранением ID.`);
  }
}

// The system's agendas come from an older dossier: some abilities were replaced in 3.1, passives and special rules are
// missing. A list nobody has changed becomes the list of the book; in a changed one only the difference is applied.
// Abilities a character has already taken are stored on the character and stay there.
function getBookAbilities(current, { old, abilities }) {
  if (current.length === old.length && old.every((id) => current.includes(id))) return abilities;
  const kept = current.filter((id) => !old.includes(id) || abilities.includes(id));
  return [...kept, ...abilities.filter((id) => !old.includes(id) && !kept.includes(id))];
}

async function updateWorldAgendas() {
  const updates = [];
  for (const item of game.items) {
    const change = item.type === "agenda" ? AGENDA_ABILITIES[libraryIdOf(item)] : null;
    // Without the new items (deleted, or a library of an older version) the old list stays whole.
    if (!change?.abilities.every((id) => change.old.includes(id) || game.items.has(id))) continue;
    const current = Array.from(item.system?.abilities ?? []);
    const next = getBookAbilities(current, change);
    if (next.join() !== current.join()) updates.push({ _id: item.id, "system.abilities": next });
  }
  if (updates.length) await Item.updateDocuments(updates);
  return updates.length;
}

// Pictures, the accent colour and the gear types the dossier items had before 0.4.0. An item that still has
// one of them gets the new value; anything else was chosen by the user and stays.
const OLD_IMAGES = new Set([
  ...["hardline", "moth", "doomed", "shadow", "guardian"].map((name) => `systems/cain/assets/Agendas/${name}.png`),
  ...["shield", "eye", "skull", "item-bag"].map((name) => `icons/svg/${name}.svg`),
  "systems/cain/assets/items/kp.png"
]);
const DEFAULT_ACCENT_COLOR = "#ff00ff";
const OLD_GEAR_TYPES = new Set(["Consumable", "Occult / Medical", "Possession"]);

// The system's homebrew library shows its blasphemies and agendas with the icons of unrelated core ones, and in the
// main agenda library most tasks, abilities and the three supplement agendas have no icon but Foundry's grey bag.
// This file has an icon for each of them and a sheet colour for the blasphemies. Foundry itself puts the icons on the
// libraries and on everything created from them (module.json, "compendiumArtMappings"); the colour is added here.
const LIBRARY_ART_PATH = `modules/${MODULE_ID}/data/homebrew-art.json`;

Hooks.on("applyCompendiumArt", (_documentClass, source, _pack, art) => {
  if (art.accent && source.system?.accentColor === DEFAULT_ACCENT_COLOR) source.system.accentColor = art.accent;
  const change = AGENDA_ABILITIES[source._id];
  if (change && source.system?.abilities) source.system.abilities = [...change.abilities];
});

// World items keep the id they have in the library, copies on actors keep a link to it.
const LIBRARY_SOURCE = new RegExp(`^Compendium\\.(?:cain\\.(?:homebrew|agendas)|${MODULE_ID}\\.harpocrates-3-1)\\.(?:Item\\.)?(\\w+)$`);

function libraryIdOf(item) {
  return LIBRARY_SOURCE.exec(item._stats?.compendiumSource ?? "")?.[1] ?? item.getFlag("cain", "originWorldId") ?? item.id;
}

function getLibraryArtUpdate(item, art) {
  const update = {};
  if (!art) return update;
  if (item.img === art.old) update.img = art.img;
  if (art.accent && item.system?.accentColor === DEFAULT_ACCENT_COLOR) update["system.accentColor"] = art.accent;
  return update;
}

function getDossierUpdate(item, original) {
  const update = {};
  if (!original || original.type !== item.type) return update;
  if (OLD_IMAGES.has(item.img) && item.img !== original.img) update.img = original.img;
  const accent = original.system?.accentColor;
  if (accent && accent !== DEFAULT_ACCENT_COLOR && item.system?.accentColor === DEFAULT_ACCENT_COLOR) update["system.accentColor"] = accent;
  if (OLD_GEAR_TYPES.has(item.system?.type) && original.system?.type) update["system.type"] = original.system.type;
  return update;
}

async function refreshLibraryItems() {
  if (!game.user?.isGM) return 0;
  const documents = (await game.packs.get(PACK_ID)?.getDocuments()) ?? [];
  const originals = new Map(documents.map((document) => [document.id, document]));
  const art = Object.assign({}, ...Object.values(await foundry.utils.fetchJsonWithTimeout(LIBRARY_ART_PATH)));

  const collectUpdates = (items) => items
    .map((item) => {
      const id = libraryIdOf(item);
      return { ...getDossierUpdate(item, originals.get(id)), ...getLibraryArtUpdate(item, art[id]), _id: item.id };
    })
    .filter((update) => Object.keys(update).length > 1);

  const worldUpdates = collectUpdates(game.items);
  if (worldUpdates.length) await Item.updateDocuments(worldUpdates);
  let refreshed = worldUpdates.length;
  for (const actor of game.actors) {
    const updates = collectUpdates(actor.items);
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
    refreshed += updates.length;
  }
  return refreshed;
}

// Before 0.4.0 a Spider or Butcher had its own portrait but the ogre's token.
async function refreshSinTokens() {
  if (!game.user?.isGM) return;
  const portraits = new Map();
  for (const actor of game.actors) {
    const sin = SIN_ACTOR_TYPES.includes(actor.type) ? NEW_SINS[actor.system?.sinType] : null;
    if (sin && actor.img === sin.img) portraits.set(actor.id, sin.img);
  }
  const isStale = (actorId, src) => portraits.has(actorId) && src !== portraits.get(actorId) && isStockSinImage(src);

  const actorUpdates = game.actors
    .filter((actor) => isStale(actor.id, actor.prototypeToken?.texture?.src))
    .map((actor) => ({ _id: actor.id, "prototypeToken.texture.src": portraits.get(actor.id) }));
  if (actorUpdates.length) await Actor.updateDocuments(actorUpdates);

  for (const scene of game.scenes) {
    const tokenUpdates = scene.tokens
      .filter((token) => isStale(token.actorId, token.texture?.src))
      .map((token) => ({ _id: token.id, "texture.src": portraits.get(token.actorId) }));
    if (tokenUpdates.length) await scene.updateEmbeddedDocuments("Token", tokenUpdates);
  }
}

// Runs once per module version. In a new world the system first imports its own libraries in "ready";
// the blasphemies the new powers belong to come from there, so wait for its flag.
function scheduleAutoImport() {
  if (!game.user?.isGM) return;
  const version = game.modules.get(MODULE_ID)?.version ?? "";
  if (game.settings.get(MODULE_ID, "importedVersion") === version) return;

  let started = false;
  const run = async () => {
    if (started) return;
    started = true;
    try {
      await importDossierToWorld({ quiet: true });
      const refreshed = await refreshLibraryItems();
      await refreshSinTokens();
      if (refreshed) ui.notifications.info(`CAIN RU 1.4 | Значки и цвета обновлены у предметов: ${refreshed}.`);
      await game.settings.set(MODULE_ID, "importedVersion", version);
    } catch (error) {
      console.error("CAIN RU 1.4 | Automatic import failed", error);
      ui.notifications.error("CAIN RU 1.4 | Не удалось добавить содержимое досье в мир. Подробности в консоли (F12).");
    }
  };

  const systemImported = () => {
    try {
      return game.settings.get("cain", "hasAutoImportedCompendiums") === true;
    } catch (_error) {
      return true;
    }
  };
  if (systemImported()) {
    run();
    return;
  }
  const onSetting = (setting) => {
    if (setting?.key !== "cain.hasAutoImportedCompendiums" || !systemImported()) return;
    Hooks.off("createSetting", onSetting);
    Hooks.off("updateSetting", onSetting);
    run();
  };
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);
}

// Settings menus must be ApplicationV2 subclasses; this one only asks for confirmation.
class ImportDossierMenu extends foundry.applications.api.ApplicationV2 {
  async render() {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Досье Харпократа 3.1" },
      content: "<p>Содержимое досье 3.1 добавляется в мир автоматически при включении модуля и после его обновления.</p><p>Добавить заново то, что было удалено из мира? Существующие предметы не дублируются.</p>"
    });
    if (confirmed) await importDossierToWorld();
    return this;
  }
}

/* -------------------------------------------- */
/*  Spider and Butcher as sin types               */
/* -------------------------------------------- */

const SIN_ACTOR_TYPES = ["sin", "npc"];

// A picture the system or this module puts on a sin by itself, as opposed to one chosen by the user.
function isStockSinImage(src) {
  return !src || src === "icons/svg/mystery-man.svg" || src.startsWith("systems/cain/assets/Sins/")
    || Object.values(NEW_SINS).some((sin) => sin.img === src);
}

function knownBiographies(actor) {
  return [actor.system?.appearance, ...Object.values(NEW_SINS).map((sin) => sin.system.biography)]
    .filter((value) => typeof value === "string" && value.trim());
}

function isAutoBiography(actor) {
  const biography = actor.system?.biography ?? "";
  if (!biography.trim()) return true;
  const plain = (value) => String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return knownBiographies(actor).some((known) => plain(known) === plain(biography));
}

function buildNewSinData(sinType, { biography = true } = {}) {
  const sin = NEW_SINS[sinType];
  const update = { img: sin.img, "system.sinType": sinType };
  for (const [field, value] of Object.entries(sin.system)) {
    if (field === "biography" && !biography) continue;
    update[`system.${field}`] = foundry.utils.deepClone(value);
  }
  return update;
}

function findSheetClass(documentName, id) {
  for (const sheets of Object.values(CONFIG[documentName]?.sheetClasses ?? {})) {
    const entry = sheets?.[id];
    if (entry?.cls) return entry.cls;
  }
  return null;
}

function patchActorSheetClass(actorSheet) {
  const original = actorSheet?.prototype?._onSinTypeSelect;
  if (!original || original.cainRu14) return;
  const wrapped = function (sinType) {
    if (NEW_SINS[sinType]) return this.actor.update(buildNewSinData(sinType, { biography: isAutoBiography(this.actor) }));
    // Back to a core sin: the system rewrites the dossier, but not a biography this module filled in.
    if (Object.values(NEW_SINS).some((sin) => sin.system.biography === this.actor.system?.biography)) {
      const actor = this.actor;
      const hookId = Hooks.on("updateActor", (updated, changes) => {
        if (updated.id !== actor.id || changes.system?.appearance === undefined) return;
        Hooks.off("updateActor", hookId);
        updated.update({ "system.biography": updated.system.appearance });
      });
    }
    return original.call(this, sinType);
  };
  wrapped.cainRu14 = true;
  actorSheet.prototype._onSinTypeSelect = wrapped;
}

function patchItemSheetClass(itemSheet) {
  const original = itemSheet?.prototype?._onSinTypeSelect;
  if (!original || original.cainRu14) return;
  const wrapped = function (sinType) {
    if (NEW_SINS[sinType]) return this.item.update({ img: NEW_SINS[sinType].img });
    return original.call(this, sinType);
  };
  wrapped.cainRu14 = true;
  itemSheet.prototype._onSinTypeSelect = wrapped;
}

// Sheet classes are registered after "setup" in Foundry 14, so patch in "ready" and again on the first render.
function patchSheets() {
  patchActorSheetClass(findSheetClass("Actor", "cain.CainActorSheet"));
  patchItemSheetClass(findSheetClass("Item", "cain.CainItemSheet"));
}

function injectSinOptions(html, current, fieldName) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  for (const select of root?.querySelectorAll(`select[name="${fieldName}"]`) ?? []) {
    const redacted = select.querySelector('option[value="redacted"]');
    for (const [key, sin] of Object.entries(NEW_SINS)) {
      if (select.querySelector(`option[value="${key}"]`)) continue;
      const option = document.createElement("option");
      option.value = key;
      option.textContent = sin.label;
      select.insertBefore(option, redacted);
    }
    if (NEW_SINS[current]) select.value = current;
  }
}

Hooks.on("renderActorSheet", (app, html) => {
  if (!isCain() || !SIN_ACTOR_TYPES.includes(app.actor?.type)) return;
  patchActorSheetClass(app.constructor);
  injectSinOptions(html, app.actor.system?.sinType, "system.sinType");
});

Hooks.on("renderItemSheet", (app, html) => {
  if (!isCain() || app.item?.type !== "domain") return;
  patchItemSheetClass(app.constructor);
  injectSinOptions(html, app.item.system?.sinSource, "system.sinSource");
});

// A sin created already as a Spider or Butcher (e.g. by a macro or an import) gets its dossier like the six core sins.
Hooks.on("preCreateActor", (actor, data) => {
  if (!isCain() || !SIN_ACTOR_TYPES.includes(actor.type)) return;
  const sinType = actor.system?.sinType;
  if (!NEW_SINS[sinType]) return;
  const update = buildNewSinData(sinType);
  for (const key of Object.keys(update)) {
    const path = key.replace(/^system\./, "");
    const given = key === "img" ? data?.img : foundry.utils.getProperty(data?.system ?? {}, path);
    if (given !== undefined && given !== "" && !(key === "img" && isStockSinImage(given))) delete update[key];
  }
  if (isStockSinImage(actor.prototypeToken?.texture?.src)) update["prototypeToken.texture.src"] = update.img ?? actor.img;
  actor.updateSource(update);
});

// The system gives every new sin the ogre's token and leaves it there when the sin type changes.
// Keep the token in step with the portrait until the user puts a picture of their own on either.
Hooks.on("preUpdateActor", (actor, changes) => {
  if (!isCain() || !SIN_ACTOR_TYPES.includes(actor.type) || !changes.img) return;
  if (foundry.utils.hasProperty(changes, "prototypeToken.texture.src")) return;
  if (!isStockSinImage(changes.img) || !isStockSinImage(actor.prototypeToken?.texture?.src)) return;
  foundry.utils.setProperty(changes, "prototypeToken.texture.src", changes.img);
});

Hooks.once("init", () => {
  if (!isCain()) return;
  game.settings.register(MODULE_ID, "importedVersion", {
    scope: "world",
    config: false,
    type: String,
    default: ""
  });
  game.settings.registerMenu(MODULE_ID, "importDossier", {
    name: "Досье Харпократа 3.1",
    label: "Добавить заново",
    hint: "Силы, подходы, добродетели, снаряжение, домены и недуги Паука и Мясника добавляются в мир автоматически. Кнопка нужна, только если вы удалили что-то из этого и хотите вернуть.",
    icon: "fas fa-rotate",
    type: ImportDossierMenu,
    restricted: true
  });
  const module = game.modules.get(MODULE_ID);
  if (module) module.api = { importDossierToWorld, refreshLibraryItems, NEW_SINS };
});

Hooks.once("ready", () => {
  if (!isCain()) return;
  patchSheets();
  scheduleAutoImport();
});
