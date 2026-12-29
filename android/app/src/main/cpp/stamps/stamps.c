// The searches behind Reticulum's stamps. RNS/Stamps.py does them in Python, which
// takes a phone minutes for one address. Python calls these through ctypes, with
// its lock released, a slice of the search at a time.
#include "sha256.h"

EXPORT int qortal_stamps_fast(void) { return sha256_in_hardware(); }

// sha256(material + stamp) <= target, all numbers with the big end first.
// stamp goes in as a random start and counts up in its last 8 bytes; it is
// the one that was found when 1 comes back. tries: how many at most, and how
// many it took. 0: none among these; -1: sizes this can't do.
EXPORT int qortal_stamp_search(const uint8_t *material, uint32_t material_len, uint8_t *stamp, uint32_t stamp_len,
                               const uint8_t target[32], uint64_t *tries, int plain) {
    compress_fn compress = compress_for(plain);
    uint32_t middle[8], goal[8];
    uint8_t tail[128] = {0};
    uint32_t rest = material_len % 64, whole = material_len - rest;
    if (stamp_len < 8 || stamp_len > 32) return -1;
    memcpy(middle, START, sizeof middle);
    for (uint32_t i = 0; i < whole; i += 64) compress(middle, material + i);
    memcpy(tail, material + whole, rest);
    memcpy(tail + rest, stamp, stamp_len);
    uint32_t used = rest + stamp_len, blocks = used + 9 <= 64 ? 1 : 2;
    uint64_t bits = (uint64_t)(material_len + stamp_len) * 8;
    tail[used] = 0x80;
    for (int i = 0; i < 8; i++) tail[blocks * 64 - 1 - i] = (uint8_t)(bits >> (8 * i));
    for (int i = 0; i < 8; i++) goal[i] = load32(target + 4 * i);

    uint8_t *counter = tail + used - 8;
    uint64_t n = 0, most = *tries;
    memcpy(&n, counter, 8);
    n = __builtin_bswap64(n);
    for (uint64_t done = 0; done < most; done++, n++) {
        uint64_t big = __builtin_bswap64(n);
        uint32_t h[8];
        memcpy(counter, &big, 8);
        memcpy(h, middle, sizeof h);
        compress(h, tail);
        if (blocks == 2) compress(h, tail + 64);
        if (h[0] > goal[0]) continue;
        int i = 0;
        while (i < 8 && h[i] == goal[i]) i++;
        if (i < 8 && h[i] > goal[i]) continue;
        memcpy(stamp, tail + rest, stamp_len);
        *tries = done + 1;
        return 1;
    }
    memcpy(stamp + stamp_len - 8, &(uint64_t){__builtin_bswap64(n)}, 8);
    return 0;
}
