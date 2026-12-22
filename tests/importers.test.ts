import { expect, test } from "bun:test";
import { parseTrackCsv } from "../src/importers";

test("reads Exportify CSV with quoted commas and multiple artists", () => {
  const csv =
    '\uFEFF"Track URI","Track Name","Artist Name(s)","Album Name"\r\n' +
    '"spotify:track:1","Hello, World","Daft Punk,Pharrell Williams","Album"\r\n' +
    '"spotify:track:2","Say ""Hi""","Air","Moon"\r\n';
  expect(parseTrackCsv(csv)).toEqual([
    { title: "Hello, World", artist: "Daft Punk, Pharrell Williams" },
    { title: 'Say "Hi"', artist: "Air" },
  ]);
});

test("reads semicolon TuneMyMusic exports and ignores files without a title column", () => {
  expect(parseTrackCsv("Track name;Artist name\nOne;A\n\n")).toEqual([{ title: "One", artist: "A" }]);
  expect(parseTrackCsv("foo,bar\n1,2")).toEqual([]);
});
