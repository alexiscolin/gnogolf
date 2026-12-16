// A series as the realm takes it (r/gnogolf/gnomes AddSeries): one row a
// gnome, "id|tier|name|traits", in id order, lines joined by "\n". Checked
// here before it is sent, as the realm checks it (rows.gno, catalogue.gno
// figureOf), so a refusal is read here, not paid for there.
import { LENGTH, decode, encode } from "./codec";
import type { Catalogue } from "./catalogue";

/** What the realm accepts in a row's name and traits (catalogue.gno maxGnomeName; rows.gno plainName; catalogue.gno
 *  figureOf; the same cases held by both: rowcases_test.gno): a name at most 24 of a-z, A-Z, 0-9, space and - ' .,
 *  a letter or digit among them (ASCII alone: no accent, no look-alike from another script); traits one look in its one
 *  form: format 1's 58 lowercase hex digits, the row's tier in them, each field read back as written (a code in its
 *  table, a colour in the palette or none, nothing worn past the vocabulary). Stricter than the realm on one count:
 *  a home, archetype or holing past its table, which the realm does not read. */
const MAX_NAME = 24;
const NAME = /^[A-Za-z0-9 '.-]*[A-Za-z0-9][A-Za-z0-9 '.-]*$/, HEX = /^[0-9a-f]*$/;
/** A name as the realm's plainName takes it. */
export const plainName = (s: string) => NAME.test(s) && s.length <= MAX_NAME;
/** Traits as the realm's figureOf takes them for a row of tier. */
export function oneForm(s: string, tier: string): boolean {
  const t = s.length === LENGTH && HEX.test(s) ? decode(s) : null;
  return !!t && t.tier === tier && encode(t) === s;
}

/** A series' rows, in id order. */
export function rowsOf(c: Catalogue, series: string): string {
  return c.gnomes.filter((g) => g.series === series).map((g) => `${g.id}|${g.tier}|${g.name}|${g.traits}`).join("\n");
}

/** What is wrong with a series' rows: ids not following on from first, a
 *  field the realm refuses, a tier other than its traits'. Empty: none. */
export function checkRows(rows: string, first: number): string[] {
  const errors: string[] = [];
  rows.split("\n").forEach((row, i) => {
    const f = row.split("|"), at = `row ${i + 1}`;
    if (f.length !== 4) return void errors.push(`${at}: not id|tier|name|traits`);
    const [id, tier, name, traits] = f;
    if (id !== String(first + i)) errors.push(`${at}: id ${id}, not ${first + i}`);
    if (!plainName(name)) errors.push(`${at}: name "${name}": at most ${MAX_NAME} of a-z, A-Z, 0-9, space and - ' ., a letter or digit among them`);
    const t = decode(traits);
    if (!t) errors.push(`${at}: traits do not decode`);
    else if (t.tier !== tier) errors.push(`${at}: tier ${tier}, its traits say ${t.tier}`);
    else if (!oneForm(traits, tier)) errors.push(`${at}: traits not in their one form (${LENGTH} hex digits, each field read back as written)`);
  });
  return errors;
}
