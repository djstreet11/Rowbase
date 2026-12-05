import Foundation
import Testing
@testable import RowbaseCore

/// TLS option parsing, shared with Python via tests/tls_vectors.json, plus live checks against local servers.
@Suite struct TLSTests {
    struct Vectors: Decodable {
        struct Case: Decodable { let driver: String; let options: [String: String]; let socket: String?; let expect: [String?]? }
        let cases: [Case]
    }

    @Test func vectors() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../tests/tls_vectors.json").standardizedFileURL
        for c in try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url)).cases {
            if let e = c.expect {
                let r = try TLS.parse(driver: c.driver, options: c.options, socket: c.socket)
                #expect([r.mode.rawValue, r.ca] == e, "\(c.driver) \(c.options)")
            } else {
                #expect(throws: RowbaseError.self, "\(c.driver) \(c.options)") { try TLS.parse(driver: c.driver, options: c.options, socket: c.socket) }
            }
        }
    }

    /// Connection-form picker: reads any alias, writes `sslmode`/`sslrootcert`, keeps unrelated options.
    @Test func formSetting() throws {
        let o = ["ssl-mode": "VERIFY_IDENTITY", "ssl-ca": "/a.pem", "charset": "utf8mb4"]
        #expect(TLS.explicitMode(driver: "mysql", options: o) == .verifyFull)
        #expect(TLS.explicitMode(driver: "postgres", options: o) == nil)
        #expect(TLS.explicitMode(driver: "mysql", options: ["ssl-mode": "sometimes"]) == nil)
        #expect(TLS.caFile(o) == "/a.pem")
        let w = TLS.setting(TLS.setting(o, mode: .require), ca: "/b.pem")
        #expect(w == ["sslmode": "require", "sslrootcert": "/b.pem", "charset": "utf8mb4"])
        #expect(try TLS.parse(driver: "postgres", options: w, socket: nil) == (.require, "/b.pem"))
        #expect(TLS.setting(TLS.setting(["sslmode": "require"], mode: nil), ca: "") == nil)
    }

    /// Local PostgreSQL over TCP has TLS off: prefer falls back to plain text, require fails.
    @Test func postgresTCP() async throws {
        let c = { (m: String) in Connection(driver: "postgres", host: "127.0.0.1", port: 5432, database: "postgres", user: NSUserName(), options: ["sslmode": m]) }
        guard let s = try? await Engine.open(c("disable"), password: nil) else { return }  // no TCP server: skip
        await s.close()
        await (try await Engine.open(c("prefer"), password: nil)).close()
        await #expect(throws: (any Error).self) { try await Engine.open(c("require"), password: nil) }
    }

    /// MariaDB/MySQL with TLS over TCP; needs ROWBASE_TEST_MYSQL_TLS=user:password@host:port/db (skipped otherwise).
    @Test func mysqlTCP() async throws {
        guard let spec = ProcessInfo.processInfo.environment["ROWBASE_TEST_MYSQL_TLS"],
              let m = spec.wholeMatch(of: /([^:]+):([^@]*)@([^:]+):(\d+)\/(.+)/) else { return }
        let pw = String(m.2)
        let c = { (mode: String) in Connection(driver: "mysql", host: String(m.3), port: Int(m.4), database: String(m.5), user: String(m.1), options: ["ssl-mode": mode]) }
        let cipher = { (mode: String) async throws -> String in
            let s = try await Engine.open(c(mode), password: pw)
            defer { Task { await s.close() } }
            return try await s.run("SHOW SESSION STATUS LIKE 'Ssl_cipher'", readOnly: true, timeout: 10, maxRows: 1).rows.first?[1] ?? ""
        }
        #expect(try await cipher("DISABLED") == "")
        #expect(try await cipher("REQUIRED") != "")
        #expect(try await cipher("PREFERRED") != "")
        await #expect(throws: (any Error).self) { try await cipher("VERIFY_IDENTITY") }  // self-signed server certificate
    }
}
