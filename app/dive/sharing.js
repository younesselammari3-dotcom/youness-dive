// Whether anything may leave this computer, and to whom. A cloud service gets
// nothing until the person said yes to that one, and a key in the environment
// is not a yes.
const here = new Set(["apple", "here", "ollama", "studio", "minicpm"]);

function ownComputer(address) {
  try {
    const { hostname } = new URL(address);
    return (
      ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ||
      hostname.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}
// A server of one's own can be on this computer or anywhere else.
const isCloud = (id, config = {}) =>
  id === "custom" ? !ownComputer(config.customBaseUrl) : !here.has(id);
// The yes belongs to one connection, and for a server to its address.
const permit = (id, config) =>
  id === "custom" ? "custom " + config.customBaseUrl : id;
const allowed = (id, config) =>
  !isCloud(id, config) ||
  (!!config.cloud && config.cloud === permit(id, config));
// The AI that gets the next request, or null when none may have it.
function activeProvider(config, { apple = false } = {}) {
  if (config.provider && allowed(config.provider, config))
    return config.provider;
  return apple ? "apple" : null;
}
module.exports = { activeProvider, allowed, isCloud, permit };
