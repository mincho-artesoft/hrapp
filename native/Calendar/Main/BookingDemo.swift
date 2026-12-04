import Foundation
#if DEBUG
import JavaScriptCore
#endif

// A launch-only switch. Never persist demo records to an account's workspace.
// Every booking operation, including notes and edits, must stay in this store.
enum BookingDemo {
    #if DEBUG
    static let enabled = ProcessInfo.processInfo.arguments.contains("--booking-demo")
    #else
    static let enabled = false
    #endif
}

#if DEBUG
actor BookingDemoWorkspace {
    static let shared = BookingDemoWorkspace()
    private var workspace: JSValue?

    func response(_ path: String, method: String, body: [String: any Sendable]?) throws -> Data {
        let failure = CloudCalendarsAPI.Failure.malformedResponse
        if workspace == nil {
            guard let script = Bundle.main.url(forResource: "BookingDemo", withExtension: "js"),
                  let catalog = Bundle.main.url(forResource: "BookingTypes", withExtension: "json"),
                  let context = JSContext() else { throw failure }
            context.evaluateScript(try String(contentsOf: script, encoding: .utf8))
            let groups = try JSONSerialization.jsonObject(with: Data(contentsOf: catalog))
            guard let result = context.objectForKeyedSubscript("createBookingDemo")?.call(withArguments: [groups]),
                  result.isObject, context.exception == nil else { throw failure }
            workspace = result
        }
        guard let workspace else { throw failure }
        workspace.context.exception = nil
        let arguments: [Any] = [path, method, body ?? [:]]
        guard let result = workspace.invokeMethod("request", withArguments: arguments),
              workspace.context.exception == nil, let value = result.toObject(),
              JSONSerialization.isValidJSONObject(value) else { throw failure }
        return try JSONSerialization.data(withJSONObject: value)
    }
}
#endif
