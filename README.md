# CssUsageAtlas

A local workroom for reconciling which owned CSS rules a Chromium session exercised with which selectors match the finished document. The North Bay exhibition includes admission, an embedded gallery legend and a print proof.

## Run on Windows

Use Node.js 22 or newer and a local installation of Chromium, Google Chrome or Edge. A fresh checkout has zero npm dependencies. The Windows locator looks for Chrome and Edge in their default install locations. Use the optional PowerShell command below for a browser installed elsewhere.

    $env:CHROMIUM_EXECUTABLE = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    npm.cmd ci
    npm.cmd run build
    npm.cmd test
    npm.cmd run test:browser
    npm.cmd start

Open http://127.0.0.1:4319/. Set ATLAS_PORT for another loopback port or ATLAS_ARCHIVE for an alternate local data directory. Recordings, plans and proofs default to .atlas/. The build creates a standalone dist/ tree with its own fixtures and entrypoint. Start the build output using node dist/app.mjs.

## Record, inspect and proof

1. Choose a revision and scene under **Browser recordings**. The viewport fields can override the initial dimensions. **Record scene** opens a short-lived Chromium profile, uses the actual page controls and saves the result. Open a saved recording for stylesheet requests, CDP use and DOM match details.
2. Select recordings of one revision and choose **Inspect selected recordings**. The matrix lists source positions and scene use. Opening a rule shows its source text and supports retaining an entry rule in shared files. **Source revision review** compares the two source versions and the recorded evidence available for each.
3. **Build plan from selection** emits shared, scene and reserve CSS. Reserve files can be downloaded for inspection. **Download installation ZIP** contains the generated styles and a manifest of scene files and linked local sources. The gzip budget shown in a draft covers the generated files in that scene’s installation list.
4. **Proof scene** or **Proof all scenes** opens the source and combined stage in Chromium. The report compares the terminal marked elements and the observed stylesheet requests. Release status uses the newest proof and the planned gzip budget.

The stage and all style material are served from the loopback workroom. The checked-in catalog is the only input for site pages, styles and registered interactions. CDP tracks rule use across a recording. DOM query evidence is sampled at the end in the top document and identifies selector matches independently of conditional CSS applicability. A rule that targets `::before` or `::after` is checked through its host elements: the report names the hosts that actually render the generated content, and tells that apart from same-kind hosts where the pseudo is absent, empty or holds other content. Proof witnesses include the computed pseudo content and paint, keyed by host and position, so a dot that changes colour, empties or disappears is reported even when the neighbouring label text and card size are identical, and a host generating content on both `::before` and `::after` keeps the two positions separate. Reported transfer is the value emitted by Chromium, including browser-observed request overhead. The workroom implements its own CSS subset scanner for the supplied fixtures, including quoted strings, nested condition groups and source offsets. It is a usage lab for these owned inputs.
