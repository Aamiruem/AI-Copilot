// IPv4 subnet / CIDR calculator — pure functions, no network access.

const toInt = (ip) => ip.split('.').reduce((a, o) => a * 256 + Number(o), 0)
export const toIp = (n) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.')

function parseIp(s) {
  const parts = String(s || '')
    .trim()
    .split('.')
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)) return null
  return toInt(parts.join('.'))
}

/** Accepts "192.168.1.10/24", "10.0.0.1 255.255.0.0" or a bare address (= /32). */
export function subnet(input) {
  const text = String(input || '').trim()
  if (!text) return { error: 'Enter an address such as 192.168.1.10/24.' }
  const [ipPart, maskPart] = text.split(/\s*\/\s*|\s+/)
  const ip = parseIp(ipPart)
  if (ip === null) return { error: `"${ipPart}" is not a valid IPv4 address.` }
  let prefix = 32
  if (maskPart !== undefined) {
    if (/^\d{1,2}$/.test(maskPart) && Number(maskPart) <= 32) prefix = Number(maskPart)
    else {
      const m = parseIp(maskPart)
      const bits = m === null ? '' : m.toString(2).padStart(32, '0')
      if (m === null || !/^1*0*$/.test(bits)) return { error: `"${maskPart}" is not a valid prefix or subnet mask.` }
      prefix = bits.indexOf('0') === -1 ? 32 : bits.indexOf('0')
    }
  }
  const size = 2 ** (32 - prefix)
  const network = Math.floor(ip / size) * size
  const broadcast = network + size - 1
  const mask = 2 ** 32 - size
  const usable = prefix >= 31 ? size : size - 2 // /31 point-to-point links (RFC 3021) and /32 single hosts
  const first = prefix >= 31 ? network : network + 1
  const last = prefix >= 31 ? broadcast : broadcast - 1
  const o1 = Math.floor(ip / 2 ** 24)
  const o2 = Math.floor(ip / 2 ** 16) % 256
  return {
    address: toIp(ip),
    prefix,
    cidr: `${toIp(network)}/${prefix}`,
    network: toIp(network),
    broadcast: prefix >= 31 ? null : toIp(broadcast),
    mask: toIp(mask),
    wildcard: toIp(size - 1),
    first: toIp(first),
    last: toIp(last),
    addresses: size,
    usable,
    cls: o1 < 128 ? 'A' : o1 < 192 ? 'B' : o1 < 224 ? 'C' : o1 < 240 ? 'D (multicast)' : 'E (reserved)',
    scope:
      o1 === 10 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168)
        ? 'private (RFC 1918)'
        : o1 === 127
          ? 'loopback'
          : o1 === 169 && o2 === 254
            ? 'link-local'
            : o1 === 100 && o2 >= 64 && o2 <= 127
              ? 'carrier-grade NAT'
              : o1 >= 224
                ? 'multicast / reserved'
                : 'public',
    binaryMask: mask
      .toString(2)
      .padStart(32, '0')
      .replace(/(.{8})(?!$)/g, '$1.'),
  }
}

/** Split a network into 2^bits equal subnets (at most 64 shown). */
export function split(cidr, bits) {
  const s = subnet(cidr)
  if (s.error) return s
  const prefix = s.prefix + bits
  if (bits < 1 || prefix > 32) return { error: `A /${s.prefix} can't be split into /${prefix} subnets.` }
  const size = 2 ** (32 - prefix)
  const base = toInt(s.network)
  return {
    prefix,
    total: 2 ** bits,
    subnets: Array.from({ length: Math.min(2 ** bits, 64) }, (_, i) => subnet(`${toIp(base + i * size)}/${prefix}`)),
  }
}
