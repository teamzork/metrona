/**
 * @fileoverview Country, region and city of an IP address, from a MaxMind-format .mmdb file
 * (MaxMind GeoLite2 City/Country or DB-IP Lite City/Country). Optional: without a database every
 * lookup is null and the dataset has no geography. Nothing about the address is kept — only the
 * place names it resolves to, and only as counts of visitors.
 *
 * The database is named by METRONA_GEOIP_DB (a path), read once per process and shared by every
 * site. Metrona never downloads it: whoever runs Metrona fetches and refreshes the file.
 */

const fs = require('fs');
const { Reader } = require('mmdb-lib');

let cached = { path: undefined, reader: null };

/** @returns {Reader|null} The reader for `dbPath`, or null when there is none or it cannot be read */
function openReader(dbPath) {
  if (!dbPath) return null;
  let mtime = 0;
  try {
    mtime = fs.statSync(dbPath).mtimeMs;
  } catch {
    return null;
  }
  const key = `${dbPath}@${mtime}`;
  if (cached.path !== key) {
    try {
      cached = { path: key, reader: new Reader(fs.readFileSync(dbPath)) };
    } catch (error) {
      console.warn(`Metrona: cannot read GeoIP database ${dbPath}: ${error.message}`);
      cached = { path: key, reader: null };
    }
  }
  return cached.reader;
}

class GeoLookup {
  /** @param {string} [dbPath] - Defaults to METRONA_GEOIP_DB */
  constructor(dbPath = process.env.METRONA_GEOIP_DB) {
    this.reader = openReader(dbPath);
    this.memo = new Map();
  }

  /** @returns {boolean} Whether lookups can return anything */
  get available() {
    return this.reader !== null;
  }

  /**
   * @param {string} ip
   * @returns {{country: string|null, countryCode: string|null, region: string|null, city: string|null}|null}
   */
  lookup(ip) {
    if (!this.reader || !ip) return null;
    if (this.memo.has(ip)) return this.memo.get(ip);
    let place = null;
    try {
      const r = this.reader.get(ip);
      if (r) {
        const en = (o) => (o && o.names && (o.names.en || Object.values(o.names)[0])) || null;
        place = {
          country: en(r.country),
          countryCode: (r.country && r.country.iso_code) || null,
          region: en(r.subdivisions && r.subdivisions[0]),
          city: en(r.city),
        };
      }
    } catch {
      place = null; // not an IP address
    }
    this.memo.set(ip, place);
    return place;
  }
}

module.exports = { GeoLookup };
