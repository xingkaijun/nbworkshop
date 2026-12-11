# Ship particulars data

Real ship and company data (ship names, IMO numbers, dimensions, DPA contact details) is **not** kept in
this repository, which is public. Keep the files on the server, outside the checkout or in this folder
(everything here except this README and the example is git-ignored), and import them with:

```bash
node packages/api/dist/cli.mjs import-particulars /path/to/file.json [--overwrite]
```

Format (see `example-particulars.json`; all values are strings):

```json
{
  "source": "where the data came from",
  "fleet": { "values": { "dpaName": "…", "postCode": "…" } },
  "ships": [ { "hullNumber": "H0001", "values": { "shipName": "…", "imoNumber": "…", "loa": "…" } } ]
}
```

- `fleet` fills the record shared by every ship (Manager & DPA); `ships` fill each ship's own items,
  matched by hull number. Either part may be left out.
- Item keys are the `key` values in `packages/shared/src/particulars.ts`.
- Items that already hold a different value are kept unless `--overwrite` is given. Hull numbers with no
  ship on the board are listed so you can add them on the Ships page first.
