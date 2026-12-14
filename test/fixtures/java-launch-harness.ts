/* Bundled for Node and run by `java-launch.posix.test.ts`: `node harness <java> <directory>`. */
import { launchJava } from "launcher/main/paper/java-launch.ts";

const [java = "", directory = ""] = process.argv.slice(2);
const launched = launchJava({ java, args: [], directory });
launched.process.stdin.write("stop\n");
launched.process.stdout.resume();
launched.process.stderr.resume();
const javaPid = await launched.javaPid;
await new Promise((resolve) => launched.process.once("close", resolve));
console.log(JSON.stringify({ javaPid, relayPid: launched.process.pid }));
