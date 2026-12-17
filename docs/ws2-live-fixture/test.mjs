import * as fs from "node:fs";

const input = JSON.parse(fs.readFileSync("input.json", "utf8"));
if (input.value * 2 !== 14) throw new Error("fixture output assertion failed");
const output = { sum: input.value * 2 };
fs.writeFileSync("output.json", JSON.stringify(output), "utf8");
if (JSON.parse(fs.readFileSync("output.json", "utf8")).sum !== 14) throw new Error("fixture output readback failed");
