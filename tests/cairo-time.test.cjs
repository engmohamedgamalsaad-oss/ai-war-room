// Egypt-time helpers: the room shows Cairo time whatever the device is set to.
// Standalone: node tests/cairo-time.test.cjs
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const LIB = path.join(__dirname, "..", "room", "room-logic.js");
const PROBE = `
const L = require(${JSON.stringify(LIB)});
const ts = "2026-12-03T20:55:18Z";
console.log(JSON.stringify({
  time: L.fmtTime(ts), stamp: L.fmtStamp(ts), date: L.fmtDate(ts), hour: L.cairoHour(ts),
  naive: L.fmtTime("2026-12-03 20:55:18"), epoch: L.fmtTime(Date.parse(ts)),
  device: new Date(ts).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" }),
  empty: L.fmtTime(""), junk: L.fmtTime("nope"), badStamp: L.fmtStamp(null), badHour: L.cairoHour("nope")
}));`;

function run(tz) {
  return JSON.parse(execFileSync(process.execPath, ["-e", PROBE], { env: Object.assign({}, process.env, { TZ: tz }) }).toString());
}

const cairo = run("Africa/Cairo"), utc = run("UTC"), tokyo = run("Asia/Tokyo"), ny = run("America/New_York");

// the same instant reads the same on every device
assert.equal(utc.time, cairo.time, "UTC device shows a different time");
assert.equal(tokyo.time, cairo.time, "Tokyo device shows a different time");
assert.equal(ny.time, cairo.time, "New York device shows a different time");
assert.equal(utc.stamp, cairo.stamp);
assert.equal(tokyo.stamp, cairo.stamp);
assert.equal(utc.date, cairo.date);

// 20:55 UTC is 22:55 in Cairo, in every process timezone
assert.equal(cairo.hour, 22);
assert.equal(utc.hour, 22);
assert.equal(tokyo.hour, 22);

// a timestamp with no zone marker is UTC, not the device's local time
assert.equal(utc.naive, cairo.time, "naive timestamp must be read as UTC");
// an epoch number works too
assert.equal(utc.epoch, cairo.time);

// this is the bug the fix removes: on a device that is not set to Cairo the old formatting showed another hour
assert.notEqual(utc.device, utc.time, "old device-time formatting should differ on a UTC device");
assert.equal(cairo.device, cairo.time, "on a Cairo device the numbers already matched");

// nothing crashes on empty or junk input
assert.equal(cairo.empty, "");
assert.equal(cairo.junk, "");
assert.equal(cairo.badStamp, "");
assert.equal(cairo.badHour, null);

console.log("cairo-time: all checks passed (" + cairo.time + " on Cairo, UTC, Tokyo and New York)");
