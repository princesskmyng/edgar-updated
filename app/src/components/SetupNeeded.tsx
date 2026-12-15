/** Shown instead of a server error when data/edgar.db hasn't been built yet. */
export function SetupNeeded() {
  return (
    <main className="setup">
      <h1>No data yet</h1>
      <p>The database (<code>data/edgar.db</code>) hasn&apos;t been built. Run the data build first, then reload this page.</p>
      <pre>{`npm run data                  rebuild from cached filings
npm run data:refresh          download the latest filings, then rebuild
python pipeline/build.py AAPL rebuild one company`}</pre>
      <p className="note">Run these from the project folder (not <code>app/</code>). The first build for a company reads every filing since 2009, so it takes a few minutes.</p>
    </main>
  );
}
