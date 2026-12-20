import Foundation

/// Fragmented MP4 for one H.264 track, one frame per fragment.
///
/// Mirrors the Android builder (Mp4BoxBuilder.kt): the desktop reads both phones
/// with the same code. Foundation only, so it can be tested off the phone.
enum Mp4BoxBuilder {
  static let timescale: Int32 = 90_000

  private static let syncFlags: UInt32 = 0x0200_0000
  private static let nonSyncFlags: UInt32 = 0x0101_0000

  // MARK: - Segments

  /// ftyp + moov. Every client needs it before any frame.
  static func initSegment(width: Int, height: Int, sps: Data, pps: Data) -> Data {
    box("ftyp", ascii("isom"), u32(512), ascii("isom"), ascii("iso2"))
      + box("moov", movieHeader(), track(width: width, height: height, sps: sps, pps: pps), extends())
  }

  /// moof + mdat holding a single frame (length-prefixed NAL units).
  static func frameSegment(
    sequence: UInt32, decodeTime: UInt64, duration: UInt32, isKey: Bool, frame: Data
  ) -> Data {
    func moof(dataOffset: UInt32) -> Data {
      box("moof",
        box("mfhd", u32(0), u32(sequence)),
        box("traf",
          box("tfhd", u32(0x0002_0000), u32(1)),          // default-base-is-moof, track 1
          box("tfdt", u32(0x0100_0000), u64(decodeTime)), // version 1: 64-bit time
          // data offset, then duration, size and flags for the one sample
          box("trun", u32(0x0000_0701), u32(1), u32(dataOffset),
            u32(duration), u32(UInt32(frame.count)), u32(isKey ? syncFlags : nonSyncFlags))))
    }
    // The offset counts from the start of moof, past the 8-byte mdat header.
    let size = UInt32(moof(dataOffset: 0).count)
    return moof(dataOffset: size + 8) + box("mdat", frame)
  }

  // MARK: - moov

  private static func movieHeader() -> Data {
    box("mvhd",
      u32(0), u32(0), u32(0), u32(1000), u32(0),  // version, times, timescale, duration
      u32(0x0001_0000), u16(0x0100), zeros(10),   // rate, volume, reserved
      matrix(), zeros(24), u32(2))                // next track id
  }

  private static func track(width: Int, height: Int, sps: Data, pps: Data) -> Data {
    let tkhd = box("tkhd",
      u32(0x0000_0007), u32(0), u32(0), u32(1), u32(0), u32(0),
      zeros(8), zeros(8), matrix(),
      u32(UInt32(width) << 16), u32(UInt32(height) << 16))
    let mdhd = box("mdhd", u32(0), u32(0), u32(0), u32(UInt32(timescale)), u32(0), u16(0x55C4), u16(0))
    let hdlr = box("hdlr", u32(0), u32(0), ascii("vide"), zeros(12), ascii("VideoHandler"), zeros(1))
    let vmhd = box("vmhd", u32(1), zeros(8))
    let dinf = box("dinf", box("dref", u32(0), u32(1), box("url ", u32(1))))
    let avc1 = box("avc1",
      zeros(6), u16(1), zeros(16),
      u16(UInt16(width)), u16(UInt16(height)),
      u32(0x0048_0000), u32(0x0048_0000), u32(0),  // 72 dpi
      u16(1), zeros(32), u16(0x0018), u16(0xFFFF),
      avcConfiguration(sps: sps, pps: pps))
    let stbl = box("stbl",
      box("stsd", u32(0), u32(1), avc1),
      box("stts", zeros(8)), box("stsc", zeros(8)), box("stsz", zeros(12)), box("stco", zeros(8)))
    return box("trak", tkhd, box("mdia", mdhd, hdlr, box("minf", vmhd, dinf, stbl)))
  }

  private static func extends() -> Data {
    box("mvex", box("trex", u32(0), u32(1), u32(1), u32(3000), u32(0), u32(nonSyncFlags)))
  }

  private static func avcConfiguration(sps: Data, pps: Data) -> Data {
    let head = [UInt8](sps.prefix(4))
    let profile = Data([
      1,
      head.count > 1 ? head[1] : 0x42,
      head.count > 2 ? head[2] : 0x00,
      head.count > 3 ? head[3] : 0x1E,
      0xFF,  // 4-byte NAL lengths
      0xE1,  // one SPS
    ])
    return box("avcC", profile, u16(UInt16(sps.count)), sps, Data([1]), u16(UInt16(pps.count)), pps)
  }

  // MARK: - Bytes

  private static func box(_ type: String, _ parts: Data...) -> Data {
    let size = parts.reduce(8) { $0 + $1.count }
    var out = Data(capacity: size)
    out.append(u32(UInt32(size)))
    out.append(ascii(type))
    for part in parts { out.append(part) }
    return out
  }

  private static func join(_ parts: Data...) -> Data {
    var out = Data()
    for part in parts { out.append(part) }
    return out
  }

  private static func matrix() -> Data {
    join(u32(0x0001_0000), zeros(12), u32(0x0001_0000), zeros(12), u32(0x4000_0000))
  }

  private static func ascii(_ s: String) -> Data { Data(s.utf8) }
  private static func zeros(_ n: Int) -> Data { Data(count: n) }
  private static func u16(_ v: UInt16) -> Data { withUnsafeBytes(of: v.bigEndian) { Data($0) } }
  private static func u32(_ v: UInt32) -> Data { withUnsafeBytes(of: v.bigEndian) { Data($0) } }
  private static func u64(_ v: UInt64) -> Data { withUnsafeBytes(of: v.bigEndian) { Data($0) } }
}
