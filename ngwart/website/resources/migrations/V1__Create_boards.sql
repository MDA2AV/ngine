-- The boards the stations sent. Applied once, by Evolve, the first time a
-- version that ships it starts -- and never edited afterwards: a change to the
-- tables is a new file, V2__..., which every database that has this one gets next.

CREATE TABLE boards
(
    id        TEXT    NOT NULL PRIMARY KEY,
    post      TEXT    NOT NULL,
    uut       INTEGER NOT NULL,
    serial    TEXT    NOT NULL DEFAULT '',
    passed    INTEGER NOT NULL,
    failed    TEXT    NOT NULL DEFAULT '',
    points    INTEGER NOT NULL DEFAULT 0,
    program   TEXT    NOT NULL,
    product   TEXT    NOT NULL,
    station   TEXT    NOT NULL DEFAULT '',
    operator  TEXT    NOT NULL DEFAULT '',
    simulated INTEGER NOT NULL DEFAULT 0,
    tested    TEXT    NOT NULL,
    received  TEXT    NOT NULL
);

CREATE INDEX ix_boards_received ON boards (received, id);
CREATE INDEX ix_boards_product ON boards (product, received);
CREATE INDEX ix_boards_post ON boards (post);
CREATE INDEX ix_boards_serial ON boards (serial);

CREATE TABLE measurements
(
    board    TEXT    NOT NULL,
    seq      INTEGER NOT NULL,
    name     TEXT    NOT NULL,
    result   TEXT    NOT NULL,
    measured TEXT    NOT NULL DEFAULT '',
    low      TEXT    NOT NULL DEFAULT '',
    high     TEXT    NOT NULL DEFAULT '',
    PRIMARY KEY (board, seq)
);
