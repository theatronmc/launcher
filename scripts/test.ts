/* The default suite: unit tests next to the code and `test/*.test.ts`, for the current platform. */
import { platformFiles, runTests } from "launcher-scripts/test-runner.ts";

process.exit(
  await runTests(platformFiles(["src/**/*.test.ts", "test/*.test.ts"]), 60000),
);
