/* Bundled for Node and run by `java-launch.posix.test.ts`: `node harness <java> <directory>`. */
import { launchJava } from "launcher/main/paper/java-launch.ts";

const [java = "", directory = ""] = process.argv.slice(2);
const launched = launchJava({ java, args: [], directory });
const closed = new Promise((resolve) => launched.process.once("close", resolve));
launched.process.stdout.resume();
launched.process.stderr.resume();
const javaPid = await launched.javaPid;
launched.process.stdin.write("stop\n");
await closed;
console.log(JSON.stringify({ javaPid, relayPid: launched.process.pid }));
