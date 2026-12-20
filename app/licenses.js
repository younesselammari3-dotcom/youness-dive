// The notices that ship with Dive, for About → Open-source licenses. They are
// files inside the app, so they can be read offline.
const fs = require("node:fs");
const path = require("node:path");

function createLicenses(folder) {
  const list = () =>
    JSON.parse(fs.readFileSync(path.join(folder, "index.json"), "utf8"));
  return {
    // Chromium lists thousands of components on a page of its own.
    page: path.join(folder, "chromium.html"),
    list,
    read(id) {
      // Only names from the list. A page can't ask for another file.
      const item = list().find((entry) => entry.id === id);
      if (!item) throw Error("That license isn’t available.");
      return fs.readFileSync(path.join(folder, item.id + ".txt"), "utf8");
    },
  };
}
const licenses = (app) =>
  createLicenses(
    app.isPackaged
      ? path.join(process.resourcesPath, "licenses")
      : path.join(__dirname, "../licenses"),
  );
module.exports = { createLicenses, licenses };
