// The published schema of pier's configuration file (`npm run generate:schemas`), as p4
// publishes its `pi.json`'s (apps/p4/scripts/generate-schemas.ts): draft 2020-12, generated
// from the schema the daemon checks with (`ConfigSchema`, src/host/config.ts), committed
// in `schemas/`; `test/config.test.ts` keeps the file in step with it. An editor checks a
// config.yaml against it with a first line of
//   # yaml-language-server: $schema=https://raw.githubusercontent.com/DArtagan/pier/main/schemas/pier-config.schema.json
//   node scripts/generate-schemas.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigSchema } from "../src/host/config.ts";

const DRAFT = "https://json-schema.org/draft/2020-12/schema";
const ID = "https://raw.githubusercontent.com/DArtagan/pier/main/schemas/pier-config.schema.json";
const GENERATED =
	"Generated from ConfigSchema in src/host/config.ts. Do not edit it by hand: run npm run generate:schemas.";

/** The schemas' files, by name, as this script writes them. */
export function renderSchemas(): ReadonlyMap<string, string> {
	const schema = { $schema: DRAFT, $id: ID, $comment: GENERATED, title: "pier's configuration", ...ConfigSchema };
	return new Map([["pier-config.schema.json", `${JSON.stringify(schema, null, "\t")}\n`]]);
}

if (import.meta.main) {
	const folder = join(import.meta.dirname, "..", "schemas");
	mkdirSync(folder, { recursive: true });
	for (const [file, text] of renderSchemas()) {
		writeFileSync(join(folder, file), text);
		console.log(`Generated schemas/${file}`);
	}
}
