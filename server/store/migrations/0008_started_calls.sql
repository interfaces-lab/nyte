CREATE TABLE started_calls (
	run TEXT NOT NULL REFERENCES runs (id),
	call TEXT NOT NULL,
	PRIMARY KEY (run, call)
) STRICT;
