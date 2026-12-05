.RECIPEPREFIX = >
CC=gcc
CFLAGS=-O2 -Wall -Wextra -pthread -D_GNU_SOURCE

# Un exécutable bin/xxx pour chaque fichier c/xxx.c présent :
# "make" fonctionne même si node_a.c ou node_c.c n'existent pas encore.
SRCS=$(wildcard c/*.c)
BINS=$(patsubst c/%.c,bin/%,$(SRCS))

all: $(BINS)

bin/%: c/%.c common/util.h common/cJSON.c common/cJSON.h
> @mkdir -p bin
> $(CC) $(CFLAGS) -o $@ $< common/cJSON.c -lm

clean:
> rm -rf bin

.PHONY: all clean
