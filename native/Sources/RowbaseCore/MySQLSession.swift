import Foundation
import MySQLNIO
import NIOCore
import NIOPosix
import NIOSSL

/// MySQL/MariaDB via MySQLNIO text protocol. The client never sets CLIENT_MULTI_STATEMENTS → one statement per call.
final class MySQLSession: DBSession, @unchecked Sendable {
    private let conn: MySQLConnection
    private var timeoutSet: Int?
    private var connectionID: String?
    private var isMariaDB = false
    private var mode: Bool?  // ANSI_QUOTES in the session's sql_mode; nil = re-read (after a SET on a write connection)
    var ansiQuotes: Bool { mode ?? false }
    var cancelSQL: String? { connectionID.map { "KILL QUERY \($0)" } }

    init(_ c: Connection, password: String?) async throws {
        let el = MultiThreadedEventLoopGroup.singleton.next()
        var mode = TLS.Mode.disable
        do {
            let addr = try c.socket.map { try SocketAddress(unixDomainSocketPath: $0) }
                ?? SocketAddress.makeAddressResolvingHost(c.host ?? "127.0.0.1", port: c.port ?? 3306)
            let tls = try TLS.parse(c)
            mode = tls.mode
            conn = try await MySQLConnection.connect(to: addr, username: c.user ?? NSUserName(), database: c.database ?? "",
                                                     password: password, tlsConfiguration: TLS.configuration(tls.mode, ca: tls.ca), on: el).get()
        } catch let e as RowbaseError {
            throw e
        } catch {
            throw RowbaseError("Connection error: \(Self.message(error))")
        }
        if mode != .disable && mode != .prefer {
            // MySQLNIO silently stays in plain text when the server does not offer TLS: enforce REQUIRED and stricter here.
            let cipher = try? await conn.simpleQuery("SHOW SESSION STATUS LIKE 'Ssl_cipher'").get().first?.column("Value")?.string
            if cipher?.isEmpty ?? true {
                try? await conn.close().get()
                throw RowbaseError("Connection error: TLS is required (ssl-mode=\(mode.rawValue)) but the server does not support it")
            }
        }
        connectionID = try? await conn.simpleQuery("SELECT CONNECTION_ID()").get().first?.column("CONNECTION_ID()")?.string
        let version = try? await conn.simpleQuery("SELECT VERSION()").get().first?.column("VERSION()")?.string
        isMariaDB = version?.lowercased().contains("mariadb") ?? false
        do { try await normalizeMode() } catch { try? await conn.close().get(); throw RowbaseError("Connection error: \(error)") }
    }

    /// Drop NO_BACKSLASH_ESCAPES from the session (the guard scanner and literals assume backslash escapes) and
    /// remember ANSI_QUOTES, which the guard honours. Same as MySQL.normalize_mode in rowbase/drivers.py.
    private func normalizeMode() async throws {
        let cur = try await exec("SELECT @@SESSION.sql_mode AS m").first?.column("m")?.string ?? ""
        let modes = cur.split(separator: ",").map(String.init)
        if modes.contains("NO_BACKSLASH_ESCAPES") {
            let keep = modes.filter { $0 != "NO_BACKSLASH_ESCAPES" }.joined(separator: ",")
            try await exec("SET SESSION sql_mode = '\(keep.replacingOccurrences(of: "'", with: "''"))'")
        }
        mode = modes.contains("ANSI_QUOTES")
    }

    static func message(_ e: Error) -> String {
        if let m = e as? MySQLError { return m.description.replacingOccurrences(of: "MySQL error: ", with: "") }
        return String(describing: e)
    }

    deinit { if !conn.isClosed { _ = conn.close() } }  // MySQLNIO asserts on deinit of an open connection

    var isAlive: Bool { !conn.isClosed }

    func close() async { try? await conn.close().get() }

    @discardableResult
    private func exec(_ sql: String) async throws -> [MySQLRow] {
        do { return try await conn.simpleQuery(sql).get() } catch { throw RowbaseError("SQL error: \(Self.message(error))") }
    }

    func txBegin(timeout: Int) async throws {
        if timeoutSet != timeout {
            _ = try? await conn.simpleQuery("SET SESSION max_execution_time=\(timeout * 1000)").get()
            _ = try? await conn.simpleQuery("SET SESSION max_statement_time=\(timeout)").get()
            timeoutSet = timeout
        }
        if mode == nil { try await normalizeMode() }
        try await exec("START TRANSACTION")
    }

    func txExec(_ sql: String) async throws -> (affected: Int, first: String?) {
        let rows = try await exec(sql)
        if let r = rows.first, let v = r.values.first {
            return (0, v.map { String(decoding: $0.readableBytesView, as: UTF8.self) })
        }
        let n = try await exec("SELECT ROW_COUNT()").first?.column("ROW_COUNT()")?.int ?? 0
        return (n, nil)
    }

    func txCommit() async throws { try await exec("COMMIT") }

    func txRollback() async { _ = try? await conn.simpleQuery("ROLLBACK").get() }

    func run(_ sql: String, readOnly: Bool, timeout: Int, maxRows: Int) async throws -> QueryResult {
        if timeoutSet != timeout {
            _ = try? await conn.simpleQuery("SET SESSION max_execution_time=\(timeout * 1000)").get()  // MySQL
            _ = try? await conn.simpleQuery("SET SESSION max_statement_time=\(timeout)").get()         // MariaDB
            timeoutSet = timeout
        }
        do {
            if mode == nil { try await normalizeMode() }
            try await exec(readOnly ? "START TRANSACTION READ ONLY" : "START TRANSACTION")
        } catch let e as RowbaseError {  // nothing of the user's has run yet (dropped pooled session): the engine may retry
            timeoutSet = nil
            throw RowbaseError(e.message, retryable: true)
        }
        var sql = sql
        let resetsMode = sql.range(of: #"^[\s(]*SET\b"#, options: [.regularExpression, .caseInsensitive]) != nil
        if isMariaDB, let r = sql.range(of: #"^\s*EXPLAIN\s+ANALYZE\s+"#, options: [.regularExpression, .caseInsensitive]) {
            sql.replaceSubrange(r, with: "ANALYZE ")  // MariaDB spells EXPLAIN ANALYZE as ANALYZE <stmt>
        }
        do {
            let started = Date()
            let (rows, seen, dropped) = try await collect(sql, keep: maxRows + 1, dropRest: readOnly)
            let elapsed = Date().timeIntervalSince(started)
            if dropped {  // connection closed mid-result instead of draining it; READ ONLY tx dies with it, the pool drops the session
                return QueryResult(columns: rows.first?.columnDefinitions.map(\.name) ?? [], rows: Self.cells(rows.prefix(maxRows)),
                                   truncated: true, elapsed: elapsed)
            }
            let cols = rows.first?.columnDefinitions.map(\.name) ?? []
            let out = Self.cells(rows.prefix(maxRows))
            var affected: Int?
            if rows.isEmpty, !Self.isQuery(sql) {
                affected = try await exec("SELECT ROW_COUNT()").first?.column("ROW_COUNT()")?.int
            }
            try await exec(readOnly ? "ROLLBACK" : "COMMIT")
            if resetsMode {  // may have changed sql_mode (write connections only); the engine reads ansiQuotes before running
                mode = nil; try? await normalizeMode()
            }
            return QueryResult(columns: cols, rows: out, truncated: seen > maxRows, elapsed: elapsed, affected: affected)
        } catch {
            _ = try? await conn.simpleQuery("ROLLBACK").get()
            if resetsMode { mode = nil }
            throw error
        }
    }

    static func cells(_ rows: ArraySlice<MySQLRow>) -> [[String?]] {
        rows.map { r in
            zip(r.values, r.columnDefinitions).map { v, def -> String? in
                guard let v else { return nil }
                let b = Array(v.readableBytesView)
                return def.characterSet == .binary ? Format.bytes(b) : String(decoding: b, as: UTF8.self)
            }
        }
    }

    /// Runs `sql` keeping only the first `keep` rows (the text protocol cannot stop a result, so the rest is read and
    /// discarded). `dropRest`: once past `keep`, close the connection instead of reading a huge remainder (RO only — an
    /// RW statement must finish so it can be committed).
    private func collect(_ sql: String, keep: Int, dropRest: Bool) async throws -> ([MySQLRow], Int, Bool) {
        final class Sink: @unchecked Sendable { var rows: [MySQLRow] = [], seen = 0, dropped = false }  // event-loop confined
        let sink = Sink(), conn = conn
        do {
            try await conn.simpleQuery(sql) { row in
                sink.seen += 1
                if sink.rows.count < keep { sink.rows.append(row); return }
                if dropRest && !sink.dropped { sink.dropped = true; _ = conn.close() }
            }.get()
        } catch {
            if !sink.dropped { throw RowbaseError("SQL error: \(Self.message(error))") }
        }
        return (sink.rows, sink.seen, sink.dropped)
    }

    static func isQuery(_ sql: String) -> Bool {
        let first = SQLGuard.analyze(sql, .mysql).first
        return ["SELECT", "SHOW", "DESC", "DESCRIBE", "EXPLAIN", "WITH", "VALUES", "TABLE"].contains(first)
    }
}
