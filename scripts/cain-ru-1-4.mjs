import { SIN_OVERRIDES } from "../data/sins.mjs";
import { TRANSLATION_FILES } from "../data/files.mjs";
import { NEW_SINS } from "../data/new-sins.mjs";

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
  "are rules that must be followed while bonding. Breaking them costs 1d3 stress.": "нужно соблюдать, пока вы связаны с добродетелью. Обет можно нарушить на один бросок, получив 2 нелетального стресса."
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

  if (toCreate.length || linked || !quiet) {
    ui.notifications.info(`CAIN RU 1.4 | Досье Харпократа 3.1: добавлено предметов ${toCreate.length}, новых сил привязано к богохульствам ${linked}.`);
  }
  if (missingBlasphemies.size) {
    ui.notifications.warn(`CAIN RU 1.4 | Не найдены богохульства в мире: ${Array.from(missingBlasphemies).join(", ")}. Импортируйте библиотеку «Хоумбрю» системы с сохранением ID.`);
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
    if (given !== undefined && given !== "" && !(key === "img" && String(given).includes("/Sins/"))) delete update[key];
  }
  actor.updateSource(update);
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
  if (module) module.api = { importDossierToWorld, NEW_SINS };
});

Hooks.once("ready", () => {
  if (!isCain()) return;
  patchSheets();
  scheduleAutoImport();
});
