import { SLICES } from './limit-store';

const now = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
`;

export const TAKE_SCRIPT = `${now}
local answer = { now }
local blocked = false
for i, key in ipairs(KEYS) do
  local limit = tonumber(ARGV[i * 3 - 2])
  local window = tonumber(ARGV[i * 3 - 1])
  local weight = tonumber(ARGV[i * 3])
  local size = window / ${SLICES}
  local oldest = math.floor(now / size) - ${SLICES}
  local saved = redis.call('HGETALL', key)
  local slices = {}
  local total = 0
  for f = 1, #saved, 2 do
    local slice = tonumber(saved[f])
    local count = tonumber(saved[f + 1])
    if slice <= oldest then
      redis.call('HDEL', key, saved[f])
    else
      slices[#slices + 1] = { slice, count }
      total = total + count
    end
  end
  local excess = total + math.max(1, weight) - limit
  local wait = 0
  if excess > 0 then
    blocked = true
    wait = window
    table.sort(slices, function(a, b) return a[1] < b[1] end)
    local freed = 0
    for _, slice in ipairs(slices) do
      freed = freed + slice[2]
      if freed >= excess then
        wait = math.max(1, math.ceil((slice[1] + ${SLICES}) * size - now))
        break
      end
    end
  end
  answer[#answer + 1] = wait
end
if not blocked then
  for i, key in ipairs(KEYS) do
    local window = tonumber(ARGV[i * 3 - 1])
    local weight = tonumber(ARGV[i * 3])
    if weight > 0 then
      local size = window / ${SLICES}
      redis.call('HINCRBY', key, string.format('%d', math.floor(now / size)), weight)
      redis.call('PEXPIRE', key, math.ceil(window + size))
    end
  end
end
return answer
`;

export const GIVE_BACK_SCRIPT = `
local count = tonumber(redis.call('HGET', KEYS[1], ARGV[1]))
if count then
  redis.call('HSET', KEYS[1], ARGV[1], string.format('%d', math.max(0, count - tonumber(ARGV[2]))))
end
return 0
`;

export const USED_SCRIPT = `${now}
local oldest = math.floor(now / (tonumber(ARGV[1]) / ${SLICES})) - ${SLICES}
local saved = redis.call('HGETALL', KEYS[1])
local total = 0
for f = 1, #saved, 2 do
  if tonumber(saved[f]) > oldest then total = total + tonumber(saved[f + 1]) end
end
return total
`;

export const ATTEMPT_SCRIPT = `${now}
local waits = {}
local attempts = {}
local blocked = false
for i, key in ipairs(KEYS) do
  local state = redis.call('HMGET', key, 'attempts', 'blockedUntil')
  attempts[i] = tonumber(state[1]) or 0
  waits[i] = math.max(0, (tonumber(state[2]) or 0) - now)
  if waits[i] > 0 then blocked = true end
end
if not blocked then
  for i, key in ipairs(KEYS) do
    local free = tonumber(ARGV[i * 4 - 3])
    local first = tonumber(ARGV[i * 4 - 2])
    local longest = tonumber(ARGV[i * 4 - 1])
    local forget = tonumber(ARGV[i * 4])
    attempts[i] = attempts[i] + 1
    local wait = 0
    if attempts[i] >= free then
      wait = math.min(longest, first * 2 ^ math.min(20, attempts[i] - free))
    end
    local blockedUntil = 0
    if wait > 0 then blockedUntil = now + wait end
    redis.call('HSET', key, 'attempts', attempts[i], 'blockedUntil', string.format('%d', blockedUntil))
    redis.call('PEXPIRE', key, string.format('%d', math.max(forget, wait)))
  end
end
return { waits, attempts }
`;

export const FORGET_SCRIPT = `
local forgotten = tonumber(ARGV[1])
for i, key in ipairs(KEYS) do
  if i <= forgotten then
    redis.call('DEL', key)
  elseif redis.call('EXISTS', key) == 1 then
    if redis.call('HINCRBY', key, 'attempts', -1) <= 0 then
      redis.call('DEL', key)
    else
      redis.call('HSET', key, 'blockedUntil', 0)
    end
  end
end
return 0
`;
