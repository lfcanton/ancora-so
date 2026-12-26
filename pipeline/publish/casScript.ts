/**
 * The compare-and-set script of the reader pointer (`docs/briefs/d14b-design.md` 4.1), BYTE FOR BYTE as the design states it (a test reads the design file and compares). One `EVAL`: the
 * pointer `snapshot:current` never moves backwards, whatever order two publishers (or a publisher and a repair) arrive in. `cut_us` is microseconds since the epoch (about 1.8e15), exact in
 * a Lua double (below 2^53). Whether Upstash Free runs `EVAL` is unverified (S2b correction 6): D14b-5 proves it on the real database.
 */
export const CAS_SCRIPT = `-- KEYS[1] = snapshot:current; ARGV = pointer json, cut_us, g
local cur = redis.call('HMGET', KEYS[1], 'cut_us', 'g')
if cur[1] then
  local c, g = tonumber(cur[1]), tonumber(cur[2])
  local nc, ng = tonumber(ARGV[2]), tonumber(ARGV[3])
  if c > nc or (c == nc and g >= ng) then return 0 end
end
redis.call('HSET', KEYS[1], 'cut_us', ARGV[2], 'g', ARGV[3], 'json', ARGV[1])
return 1`;
