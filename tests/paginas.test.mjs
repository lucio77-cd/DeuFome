// A política de segurança (vercel.json) não permite script escrito dentro do HTML: ele é bloqueado em silêncio.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const raiz = new URL("../", import.meta.url);
const paginas = ["", "painel/"].flatMap((pasta) =>
  readdirSync(new URL(pasta || ".", raiz)).filter((n) => n.endsWith(".html")).map((n) => pasta + n));

test("nenhuma página tem script inline (a CSP bloquearia)", () => {
  assert.ok(paginas.includes("index.html"));
  for (const pagina of paginas) {
    const html = readFileSync(new URL(pagina, raiz), "utf8");
    for (const [tag, atributos] of html.matchAll(/<script\b([^>]*)>/gi)) {
      assert.match(atributos, /\ssrc=/i, `${pagina}: ${tag}`);
    }
    assert.doesNotMatch(html, /<[^>]+\son[a-z]+\s*=/i, `${pagina}: atributo de evento inline`);
  }
});
