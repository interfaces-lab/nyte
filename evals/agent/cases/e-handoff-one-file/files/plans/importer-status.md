# Importer: status

As of December 24, 2026. Nothing below is written down anywhere else.

## The owner's decisions

- Two real payments on one day to one payee for one amount must both survive. The bank's reference column tells them apart. `withoutDuplicates` ignores it today, which is the bug to fix first.
- Amounts stay whole cents. No decimal library.
- The bank sandbox may be called for at most $40 in total. $11 is spent.

## Where the work is

- Reading rows is `src/rows.ts`. A line without a reference column is an old export and still has to load.
- Dropping repeats is `src/duplicates.ts`. It compares every row with every earlier one, which takes 9 s on the 40,000 row export.
- The tests are in `test/rows.test.ts`. None covers a refund on the same day.

## Tried and dropped

- Hashing the whole line: Harbor Bank pads the payee differently on each export, so a repeat gets a new hash.
- Asking the bank for its own list of repeats: the endpoint, `/v2/repeats`, answers only for the last 7 days.

## Next

1. Read the reference column and compare by it.
2. Replace the pairwise comparison with a set.
3. Try the Harbor Bank export from November, the one that failed.
