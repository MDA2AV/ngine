# ngwart

The website of ngwart, the end-of-line test sequencer: how the test stations work, what each product's test checks, and every board the stations have tested -- its verdict, its serial and each value it measured -- updated live. Open to anybody with the address.

## Who it is for

The engineers and the quality people behind the stations. To explain the system to somebody new, to look up what a product's test checks and against which limits, and to see from anywhere what the line is producing -- which boards passed, which failed and on what -- without walking to the station.

## What it does

- **How it works** (`./`): a test is a table; one cycle on the fixture; what keeps a bad board from passing; calibration; the instruments; what every board leaves behind.
- **Products** (`products.html`): 1168ESG, PRIVACY, SMOKED and CARGO, a card each with what it tests, then side by side.
- **A page for each product** (`product.html?id=1168esg`, `privacy`, `smoked`, `cargo`):
  - what the stations have sent for it so far, with a way into its boards in the results;
  - the cycle step by step, with each step's waits, frames, relays, supply settings and the points it judges;
  - how its boards are found and powered: the supply channels, which boards each feeds, and the relay on each terminal;
  - where the camera looks: a map of the frame with every indicator and its search window, the camera's settings and the colour targets;
  - every test point with what it measures, where it is read and its limit, filtered by kind;
  - its calibrations, what each one writes and when it last ran;
  - what happens when a step fails, and what every board leaves behind.
- **Results** (`results.html`):
  - per product, the boards tested, how many passed, how many today and when the last one came in;
  - which tests fail most -- each failed board counted once, by the first test it failed;
  - every board, newest first, filtered by product, by result, or by a serial, a failed test or a station;
  - every point of a board with its value and its limits, the failed ones first in view;
  - new boards appear the moment a station sends one.
- **Light and dark**, following the device, with a switch in the bar that the browser remembers. Every page works at phone width.
- **Stations send boards in** (`POST station/results`). A station waits three seconds at most and never fails a board because the site is down or it is offline.

## Decisions the owner made

- **No keys.** Anybody with the address can read the results, and a station posts without one. The owner chose this knowing that anybody who finds the address could also send boards in; what one post may hold is bounded, and so is how many boards are kept.
- Simulated runs are kept but hidden unless asked for, so a dry run at a desk never counts.
- The newest 25 000 boards are kept. The stations' own files and history are the record; this is a view of it.

## What it does not do

- It does not run tests, or change anything on a station.
- It is not the system of record: a board the site never received is still in the station's LOG.txt, DATA.txt and history.
- No accounts, no keys.
- It is not meant to be found: every page asks search engines not to index it.
