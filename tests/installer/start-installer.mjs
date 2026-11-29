// Starts the release installer from the source checkout, as server.js does in a
// release, for the installer browser journey. Settings come from the environment.
import { startInstaller } from "../../scripts/release/installer.mjs";

startInstaller();
