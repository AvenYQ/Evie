// Side-effect module: `main.ts` imports this first before any module reads `process.env`.
import { applyEvieStartupEnvironment } from "./evieStartupEnv.ts";

applyEvieStartupEnvironment(process.env);
