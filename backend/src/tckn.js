const crypto = require("crypto");

function isDigits11(s) {
  return typeof s === "string" && /^\d{11}$/.test(s);
}

// T.C. Kimlik No doğrulama (11 hane + matematiksel kontrol)
// Kurallar:
// - İlk hane 0 olamaz
// - 10. hane: ((tek haneler toplamı * 7) - çift haneler toplamı) mod 10
// - 11. hane: ilk 10 hanenin toplamı mod 10
function isValidTckn(tckn) {
  if (!isDigits11(tckn)) return false;
  const d = tckn.split("").map((x) => Number(x));
  if (d[0] === 0) return false;

  const oddSum = d[0] + d[2] + d[4] + d[6] + d[8];
  const evenSum = d[1] + d[3] + d[5] + d[7];
  const digit10 = ((oddSum * 7 - evenSum) % 10 + 10) % 10;
  const digit11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;

  return d[9] === digit10 && d[10] === digit11;
}

function sha256Hex(input) {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

module.exports = {
  isValidTckn,
  sha256Hex
};


