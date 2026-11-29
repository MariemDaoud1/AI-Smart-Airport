CC=gcc
CFLAGS=-O2 -Wall -Wextra -pthread -D_GNU_SOURCE
BINS=bin/race bin/periodic bin/node_a bin/node_c

all: $(BINS)
bin/%: c/%.c common/util.h common/cJSON.c common/cJSON.h
	@mkdir -p bin
	$(CC) $(CFLAGS) -o $@ $< common/cJSON.c -lm
clean:
	rm -rf bin