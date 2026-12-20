import * as fs from "node:fs";

const input = JSON.parse(fs.readFileSync("input.json", "utf8"));
const output = { sum: input.value * 2 };
fs.writeFileSync("output.json", JSON.stringify(output), "utf8");
