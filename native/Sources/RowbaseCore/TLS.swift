import Foundation
import NIOSSL

/// TLS option names → mode, shared with Python (rowbase/drivers.py `tls`) via tests/tls_vectors.json.
public enum TLS {
    public enum Mode: String, Sendable { case disable, prefer, require, verifyCA = "verify-ca", verifyFull = "verify-full" }

    static let modes: [String: [String: Mode]] = [
        "mysql": ["disable": .disable, "disabled": .disable, "prefer": .prefer, "preferred": .prefer, "require": .require,
                  "required": .require, "verify-ca": .verifyCA, "verify-identity": .verifyFull, "verify-full": .verifyFull],
        "postgres": ["disable": .disable, "allow": .prefer, "prefer": .prefer, "require": .require, "verify-ca": .verifyCA,
                     "verify-full": .verifyFull],
    ]
    static let keys: [String: (mode: [String], ca: [String], fallback: Mode)] = [
        "mysql": (["ssl-mode", "sslmode"], ["ssl-ca", "sslrootcert"], .prefer),
        "postgres": (["sslmode"], ["sslrootcert"], .disable),
    ]
    static let aliases = ["mariadb": "mysql", "postgresql": "postgres", "pg": "postgres", "sqlite3": "sqlite"]

    /// Mode and CA file of a connection. A unix socket never uses TLS; defaults: MySQL PREFERRED, PostgreSQL disable.
    public static func parse(driver: String, options: [String: String]?, socket: String?) throws -> (mode: Mode, ca: String?) {
        let drv = aliases[driver] ?? driver
        guard let k = keys[drv], socket?.isEmpty ?? true else { return (.disable, nil) }
        let o = options ?? [:]
        let ca = k.ca.lazy.compactMap { o[$0] }.first { !$0.isEmpty }
        guard let raw = k.mode.lazy.compactMap({ o[$0] }).first(where: { !$0.isEmpty }) else { return (k.fallback, ca) }
        guard let m = modes[drv]?[raw.lowercased().replacingOccurrences(of: "_", with: "-")] else {
            throw RowbaseError("Unknown \(k.mode[0]) '\(raw)' (use one of: \(Set(modes[drv]!.keys).sorted().joined(separator: ", ")))")
        }
        return (m, ca)
    }

    /// Mode set explicitly in `options` for the connection form's picker; nil = none (driver default) or unrecognised.
    public static func explicitMode(driver: String, options: [String: String]?) -> Mode? {
        let drv = aliases[driver] ?? driver
        guard let k = keys[drv], let raw = k.mode.lazy.compactMap({ options?[$0] }).first(where: { !$0.isEmpty }) else { return nil }
        return modes[drv]?[raw.lowercased().replacingOccurrences(of: "_", with: "-")]
    }

    /// CA file from `options` under any accepted key.
    public static func caFile(_ options: [String: String]?) -> String? {
        ["ssl-ca", "sslrootcert"].lazy.compactMap { options?[$0] }.first { !$0.isEmpty }
    }

    /// Form write (same rule as the web UI): keys `sslmode` / `sslrootcert`, accepted by both drivers, replace every alias.
    /// nil mode = driver default (key removed).
    public static func setting(_ options: [String: String]?, mode: Mode?) -> [String: String]? {
        var o = options ?? [:]
        o["ssl-mode"] = nil; o["sslmode"] = mode?.rawValue
        return o.isEmpty ? nil : o
    }

    public static func setting(_ options: [String: String]?, ca: String) -> [String: String]? {
        var o = options ?? [:]
        o["ssl-ca"] = nil; o["sslrootcert"] = ca.isEmpty ? nil : ca
        return o.isEmpty ? nil : o
    }

    public static func parse(_ c: Connection) throws -> (mode: Mode, ca: String?) {
        try parse(driver: c.driver, options: c.options, socket: c.socket)
    }

    /// Client config: prefer/require encrypt without verifying (libpq semantics); verify-ca checks the chain,
    /// verify-full also the host name. nil for disable.
    public static func configuration(_ mode: Mode, ca: String?) -> TLSConfiguration? {
        if mode == .disable { return nil }
        var t = TLSConfiguration.makeClientConfiguration()
        switch mode {
        case .verifyFull: t.certificateVerification = .fullVerification
        case .verifyCA: t.certificateVerification = .noHostnameVerification
        default: t.certificateVerification = .none
        }
        if let ca, mode == .verifyCA || mode == .verifyFull { t.trustRoots = .file(ca) }
        return t
    }
}
