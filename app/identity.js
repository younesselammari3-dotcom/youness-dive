// Who this copy is. The installed app and the development copy never share
// settings, keys or macOS permissions, and neither touches any other app.
const path = require("node:path");

const names = { release: "Youness Dive", development: "Youness Dive Dev" };
const ids = {
  release: "app.younessdive.desktop",
  development: "app.younessdive.desktop.dev",
};

// A test may have chosen its own folder already. Leave that one alone.
function ownData(app) {
  if (app.isPackaged) return;
  const standard = path.join(app.getPath("appData"), app.getName());
  if (app.getPath("userData") === standard)
    app.setPath(
      "userData",
      path.join(app.getPath("appData"), names.development),
    );
}
// After a crash, macOS asks at the next start whether to reopen the windows, and
// nothing else starts until somebody answers. Dive keeps its own record of
// unfinished work, so it starts right away. Call it before the app is ready.
function startsAtOnce(preferences) {
  if (process.platform === "darwin")
    preferences?.registerDefaults?.({ ApplePersistenceIgnoreState: true });
}

module.exports = {
  startsAtOnce,
  names,
  ids,
  ownData,
};
