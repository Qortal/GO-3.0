// The key pairs behind a link request's stamp: an X25519 key whose public half,
// hashed with the link's material, is small enough. Reticulum makes a new pair
// for each try. Here each try is the key before plus 8, which costs one addition
// on the curve in place of a whole multiplication, about a hundredth.
//
// The first key is random and secret. Which try it was is the only thing the
// time tells, and that says nothing about the first key. Nothing here branches
// on a key or looks something up with it.
#include "sha256.h"

typedef struct { uint64_t v[5]; } fe;  // a number modulo 2^255 - 19, 51 bits each
typedef unsigned __int128 u128;
#define MASK 0x7ffffffffffffULL

static fe fe_load(const uint8_t b[32]) {
    uint64_t w[4];
    memcpy(w, b, 32);
    return (fe){{w[0] & MASK, (w[0] >> 51 | w[1] << 13) & MASK, (w[1] >> 38 | w[2] << 26) & MASK,
                 (w[2] >> 25 | w[3] << 39) & MASK, w[3] >> 12 & MASK}};
}

static fe fe_carry(fe a) {
    for (int i = 0; i < 4; i++) { a.v[i + 1] += a.v[i] >> 51; a.v[i] &= MASK; }
    a.v[0] += 19 * (a.v[4] >> 51); a.v[4] &= MASK;
    return a;
}

static void fe_store(uint8_t b[32], fe a) {
    a = fe_carry(fe_carry(a));
    uint64_t q = (a.v[0] + 19) >> 51;
    for (int i = 1; i < 5; i++) q = (a.v[i] + q) >> 51;
    a.v[0] += 19 * q;
    for (int i = 0; i < 4; i++) { a.v[i + 1] += a.v[i] >> 51; a.v[i] &= MASK; }
    a.v[4] &= MASK;
    uint64_t w[4] = {a.v[0] | a.v[1] << 51, a.v[1] >> 13 | a.v[2] << 38, a.v[2] >> 26 | a.v[3] << 25,
                     a.v[3] >> 39 | a.v[4] << 12};
    memcpy(b, w, 32);
}

static fe fe_add(fe a, fe b) {
    for (int i = 0; i < 5; i++) a.v[i] += b.v[i];
    return fe_carry(a);
}

static fe fe_sub(fe a, fe b) {  // plus 4p, so that no part falls below zero
    a.v[0] += 0x1fffffffffffb4ULL - b.v[0];
    for (int i = 1; i < 5; i++) a.v[i] += 0x1ffffffffffffcULL - b.v[i];
    return fe_carry(a);
}

static fe fe_mul(fe a, fe b) {
    const uint64_t *x = a.v, *y = b.v;
    uint64_t y1 = 19 * y[1], y2 = 19 * y[2], y3 = 19 * y[3], y4 = 19 * y[4];
    u128 r0 = (u128)x[0] * y[0] + (u128)x[1] * y4 + (u128)x[2] * y3 + (u128)x[3] * y2 + (u128)x[4] * y1;
    u128 r1 = (u128)x[0] * y[1] + (u128)x[1] * y[0] + (u128)x[2] * y4 + (u128)x[3] * y3 + (u128)x[4] * y2;
    u128 r2 = (u128)x[0] * y[2] + (u128)x[1] * y[1] + (u128)x[2] * y[0] + (u128)x[3] * y4 + (u128)x[4] * y3;
    u128 r3 = (u128)x[0] * y[3] + (u128)x[1] * y[2] + (u128)x[2] * y[1] + (u128)x[3] * y[0] + (u128)x[4] * y4;
    u128 r4 = (u128)x[0] * y[4] + (u128)x[1] * y[3] + (u128)x[2] * y[2] + (u128)x[3] * y[1] + (u128)x[4] * y[0];
    fe r;
    r1 += (uint64_t)(r0 >> 51); r.v[0] = (uint64_t)r0 & MASK;
    r2 += (uint64_t)(r1 >> 51); r.v[1] = (uint64_t)r1 & MASK;
    r3 += (uint64_t)(r2 >> 51); r.v[2] = (uint64_t)r2 & MASK;
    r4 += (uint64_t)(r3 >> 51); r.v[3] = (uint64_t)r3 & MASK;
    r.v[0] += 19 * (uint64_t)(r4 >> 51); r.v[4] = (uint64_t)r4 & MASK;
    r.v[1] += r.v[0] >> 51; r.v[0] &= MASK;
    return r;
}

static const fe ONE = {{1, 0, 0, 0, 0}};

static fe fe_invert(fe a) {  // a^(p - 2); p - 2 is all ones but for bits 2 and 4
    fe r = ONE;
    for (int bit = 254; bit >= 0; bit--) {
        r = fe_mul(r, r);
        if (bit != 2 && bit != 4) r = fe_mul(r, a);
    }
    return r;
}

typedef struct { fe x, y, z, t; } point;             // extended coordinates on the Edwards form of the curve
typedef struct { fe plus, minus, t2d, z2; } addend;  // y + x, y - x, 2dt, 2z

static const uint8_t BASE_X[32] = {0x1a, 0xd5, 0x25, 0x8f, 0x60, 0x2d, 0x56, 0xc9, 0xb2, 0xa7, 0x25, 0x95, 0x60, 0xc7, 0x2c, 0x69,
                                   0x5c, 0xdc, 0xd6, 0xfd, 0x31, 0xe2, 0xa4, 0xc0, 0xfe, 0x53, 0x6e, 0xcd, 0xd3, 0x36, 0x69, 0x21};
static const uint8_t BASE_Y[32] = {0x58, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66,
                                   0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66};
static const uint8_t TWICE_D[32] = {0x59, 0xf1, 0xb2, 0x26, 0x94, 0x9b, 0xd6, 0xeb, 0x56, 0xb1, 0x83, 0x82, 0x9a, 0x14, 0xe0, 0x00,
                                    0x30, 0xd1, 0xf3, 0xee, 0xf2, 0x80, 0x8e, 0x19, 0xe7, 0xfc, 0xdf, 0x56, 0xdc, 0xd9, 0x06, 0x24};

static addend as_addend(point p, fe twice_d) {
    return (addend){fe_add(p.y, p.x), fe_sub(p.y, p.x), fe_mul(p.t, twice_d), fe_add(p.z, p.z)};
}

static point add(point p, const addend *q) {  // right for every pair of points, equal ones too
    fe a = fe_mul(fe_sub(p.y, p.x), q->minus), b = fe_mul(fe_add(p.y, p.x), q->plus);
    fe c = fe_mul(p.t, q->t2d), d = fe_mul(p.z, q->z2);
    fe e = fe_sub(b, a), f = fe_sub(d, c), g = fe_add(d, c), h = fe_add(b, a);
    return (point){fe_mul(e, f), fe_mul(g, h), fe_mul(f, g), fe_mul(e, h)};
}

static void choose(fe *a, const fe *b, uint64_t mask) {
    for (int i = 0; i < 5; i++) a->v[i] ^= mask & (a->v[i] ^ b->v[i]);
}

static point times_base(const uint8_t key[32], point base, fe twice_d) {
    point sum = {{{0}}, ONE, ONE, {{0}}};
    addend b = as_addend(base, twice_d);
    for (int bit = 254; bit >= 0; bit--) {
        addend same = as_addend(sum, twice_d);
        sum = add(sum, &same);
        point more = add(sum, &b);
        uint64_t mask = 0 - (uint64_t)(key[bit / 8] >> (bit % 8) & 1);
        choose(&sum.x, &more.x, mask); choose(&sum.y, &more.y, mask);
        choose(&sum.z, &more.z, mask); choose(&sum.t, &more.t, mask);
    }
    return sum;
}

#define AT_ONCE 64

// sha256(material + public key) <= target, for a pair with this public key.
// key goes in as 32 random bytes and comes back as the private key that was
// found, public_key as its public half. tries, return value and plain: see
// qortal_stamp_search. After a 0 start again with new random bytes.
EXPORT int qortal_link_key_search(const uint8_t *material, uint32_t material_len, uint8_t key[32], uint8_t public_key[32],
                                  const uint8_t target[32], uint64_t *tries, int plain) {
    compress_fn compress = compress_for(plain);
    uint32_t goal[8];
    uint8_t text[128 + 64] = {0};
    uint32_t used = material_len + 32, blocks = (used + 9 + 63) / 64;
    if (material_len > 128) return -1;
    memcpy(text, material, material_len);
    text[used] = 0x80;
    text[blocks * 64 - 2] = (uint8_t)(used >> 5); text[blocks * 64 - 1] = (uint8_t)(used << 3);
    for (int i = 0; i < 8; i++) goal[i] = load32(target + 4 * i);

    key[0] &= 248; key[31] &= 127; key[31] |= 64;
    fe twice_d = fe_load(TWICE_D);
    point base = {fe_load(BASE_X), fe_load(BASE_Y), ONE, {{0}}};
    base.t = fe_mul(base.x, base.y);
    point now = times_base(key, base, twice_d), step = base;
    for (int i = 0; i < 3; i++) { addend same = as_addend(step, twice_d); step = add(step, &same); }
    addend eight = as_addend(step, twice_d);

    uint64_t most = *tries, done = 0;
    while (done < most) {
        fe above[AT_ONCE], below[AT_ONCE], product[AT_ONCE];
        for (int i = 0; i < AT_ONCE; i++) {  // u = (z + y) / (z - y), all the divisions as one
            above[i] = fe_add(now.z, now.y);
            below[i] = fe_sub(now.z, now.y);
            product[i] = i ? fe_mul(product[i - 1], below[i]) : below[i];
            now = add(now, &eight);
        }
        fe rest = fe_invert(product[AT_ONCE - 1]);
        uint8_t u[AT_ONCE][32];
        for (int i = AT_ONCE - 1; i >= 0; i--) {
            fe_store(u[i], fe_mul(above[i], i ? fe_mul(rest, product[i - 1]) : rest));
            rest = fe_mul(rest, below[i]);
        }
        for (int i = 0; i < AT_ONCE; i++) {
            uint32_t h[8];
            memcpy(text + material_len, u[i], 32);
            memcpy(h, START, sizeof h);
            for (uint32_t b = 0; b < blocks; b++) compress(h, text + 64 * b);
            int k = 0;
            while (k < 8 && h[k] == goal[k]) k++;
            if (k < 8 && h[k] > goal[k]) continue;
            uint64_t carry = 8 * (done + i);
            for (int j = 0; j < 32; j++) { carry += key[j]; key[j] = (uint8_t)carry; carry >>= 8; }
            if ((key[31] & 192) != 64) return 0;  // ran over the end of what a key can be: about 1 in 2^200
            memcpy(public_key, u[i], 32);
            *tries = done + i + 1;
            return 1;
        }
        done += AT_ONCE;
    }
    *tries = done;
    return 0;
}
