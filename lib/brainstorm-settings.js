import path from "node:path";
import { createJsonStateStore } from "./state-store.js";

const dataDirectory = path.resolve(
  process.env.TOLUWALASE_DATA_DIR || process.env.FEI_DATA_DIR || "./data"
);
const store = createJsonStateStore({
  filePath: path.join(dataDirectory, "brainstorm-settings.json"),
  defaults: { enabledGroups: [] }
});

export async function getBrainstormGroups() {
  const value = await store.get("enabledGroups");
  return Array.isArray(value) ? [...new Set(value.filter(id =>
    typeof id === "string" && id.endsWith("@g.us")
  ))] : [];
}

export async function setBrainstormGroup(groupJid, enabled) {
  const jid = String(groupJid || "").trim();
  if (!jid.endsWith("@g.us")) throw new TypeError("Invalid group.");
  return store.update(state => {
    const groups = new Set(Array.isArray(state.enabledGroups) ? state.enabledGroups : []);
    if (enabled) groups.add(jid);
    else groups.delete(jid);
    state.enabledGroups = [...groups];
    return state.enabledGroups;
  });
}

export async function isBrainstormEnabled(groupJid) {
  const groups = await getBrainstormGroups();
  return groups.includes(String(groupJid || ""));
}
