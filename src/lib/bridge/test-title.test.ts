import assert from "node:assert/strict";
import test from "node:test";
import { isObviousTestTitle } from "./test-title.ts";

test("obvious test titles match", () => {
  for (const n of ["test","TESTING","test 1","Test","testing","TESTSISJSHjShv","TEST Bridge ekdknkd","test story","test For OCI UPLOAD","INTERNAL TEST ONLY — OCI Storage E2E","hgujlh","FJJFV"])
    assert.equal(isObviousTestTitle(n), true, n);
});
test("real catalogue titles never match", () => {
  for (const n of ["Pranayam 1947","Malayalakkara Residency","Jananam 1947 Pranayam Thudarunnu","ANJAAMVEDHAM","Koodal","Swapna Sundari","Sevagramam","Pazhuth","AANDAAL","Kombal","Ama","SHRI BALAJI PHOTO STUDIO","Chicken Curry","Bahumukham - Good, Bad & The Actor","Ali's Nature","Civilian","Imran 3:185","GOD FREQUENCY","Lunch Break","Buffering","Heal - Note to self","The Second Home","ISHA-Malayalam Horror","Jami","Jamalinte Punchiri (Jamal's Smile)"])
    assert.equal(isObviousTestTitle(n), false, n);
});
