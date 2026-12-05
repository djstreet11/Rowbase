import Foundation
import Testing
@testable import RowbaseCore

/// Same history.jsonl contract as rowbase/store.py: both suites read tests/history_vectors.json.
@Suite struct HistoryTests {
    struct Read: Decodable { let limit: Int; let conn: String?; let expect: [[String: JSONValue]] }
    struct Vectors: Decodable { let maxBytes: Int; let keep: Int; let lines: [String]; let reads: [Read] }
    enum JSONValue: Decodable, Equatable {
        case s(String), n(Double)
        init(from d: Decoder) throws {
            let c = try d.singleValueContainer()
            if let v = try? c.decode(Double.self) { self = .n(v) } else { self = .s(try c.decode(String.self)) }
        }
    }
    let v: Vectors = {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/history_vectors.json").standardizedFileURL
        return try! JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
    }()

    func tmpURL() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("rowbase-hist-\(UUID().uuidString).jsonl") }

    func fields(_ e: History.Entry) -> [String: JSONValue] {
        var d: [String: JSONValue] = ["ts": .s(e.ts), "conn": .s(e.conn), "sql": .s(e.sql)]
        if let x = e.source { d["source"] = .s(x) }
        if let x = e.rows { d["rows"] = .n(Double(x)) }
        if let x = e.elapsed { d["elapsed"] = .n(x) }
        if let x = e.error { d["error"] = .s(x) }
        if let x = e.affected { d["affected"] = .n(Double(x)) }
        if let x = e.db { d["db"] = .s(x) }
        return d
    }

    @Test func vectors() throws {
        #expect(History.maxBytes == v.maxBytes && History.keep == v.keep)
        let url = tmpURL()
        defer { try? FileManager.default.removeItem(at: url) }
        try (v.lines.joined(separator: "\n") + "\n").write(to: url, atomically: true, encoding: .utf8)
        let h = History(url: url)
        for r in v.reads {
            #expect(h.read(limit: r.limit, conn: r.conn).map(fields) == r.expect, "\(r.conn ?? "all") limit \(r.limit)")
        }
    }

    @Test func roundTripAndTrim() throws {
        let url = tmpURL()
        defer { try? FileManager.default.removeItem(at: url) }
        let h = History(url: url, maxBytes: 600, keep: 3)
        for i in 0..<20 { h.add(.init(conn: i % 2 == 1 ? "a" : "b", connName: nil, sql: "SELECT \(i)", source: "", db: i == 19 ? "shop" : nil)) }
        let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
        #expect((attrs[.posixPermissions] as? Int) == 0o600)
        #expect((attrs[.size] as? Int ?? 0) <= 600)
        let all = h.read()
        #expect(all.first?.sql == "SELECT 19" && all.first?.db == "shop" && all.count < 20)
        #expect(h.read(conn: "a").first?.sql == "SELECT 19")
        let left = try FileManager.default.contentsOfDirectory(atPath: url.deletingLastPathComponent().path)
        #expect(!left.contains { $0.hasPrefix(url.lastPathComponent) && $0.hasSuffix(".tmp") })
    }
}
