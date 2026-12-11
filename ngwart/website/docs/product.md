# ngwart

The website of ngwart, the end-of-line test sequencer: how the test stations work and what each product's test checks, open to anybody with the address; and every board the stations have tested, with its verdict, its serial and each value it measured, open with the view key and updated live.

## Who it is for

The engineers and the quality people behind the stations. To explain the system to somebody new, to look up what a product's test checks and against which limits, and to see from anywhere what the line is producing -- which boards passed, which failed and on what -- without walking to the station.

## What it does

- **How it works** (`./`): a test is a table; one cycle on the fixture; what keeps a bad board from passing; calibration; the instruments; what every board leaves behind.
- **Products** (`products.html`): 1168ESG, PRIVACY, SMOKED and CARGO side by side, then each one's sequence, limits and calibrations.
- **Results** (`results.html`), with the view key:
  - per product, the boards tested, how many passed, how many today and when the last one came in;
  - which tests fail most -- each failed board counted once, by the first test it failed;
  - every board, newest first, filtered by product, by result, or by a serial, a failed test or a station;
  - every point of a board with its value and its limits, the failed ones first in view;
  - new boards appear the moment a station sends one.
- **Stations send boards in** (`POST station/results`, with the station key). A station waits three seconds at most and never fails a board because the site is down or it is offline.

## Decisions the owner made

- The results are closed without the view key: they hold serial numbers and measurements of customer boards.
- A station is refused without the station key, so nobody else can put boards in.
- Simulated runs are kept but hidden unless asked for, so a dry run at a desk never counts.
- The newest 25 000 boards are kept. The stations' own files and history are the record; this is a view of it.

## What it does not do

- It does not run tests, or change anything on a station.
- It is not the system of record: a board the site never received is still in the station's LOG.txt, DATA.txt and history.
- No accounts: one key opens the results for whoever has it, and closes them all when it changes.
- It is not meant to be found: every page asks search engines not to index it.
