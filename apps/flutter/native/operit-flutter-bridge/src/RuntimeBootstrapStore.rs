use operit_host_data_rescue::bootstrap;
use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeBootstrapReadResponse {
    ok: bool,
    value: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeBootstrapWriteResponse {
    ok: bool,
    error: Option<String>,
}

/// Reads the native bootstrap record without creating the Runtime.
///
/// On desktop builds the shared device registry is loaded first: the CLI's
/// legacy registry merges into the client bootstrap file, so the GUI sees
/// CLI-registered identities without frontend-side discovery code. The
/// merged document is returned as the bootstrap record verbatim.
#[allow(non_snake_case)]
pub fn readNativeRuntimeBootstrapConfig(defaultRuntimeRoot: PathBuf) -> String {
    #[cfg(feature = "desktop-cli")]
    if let Ok(merged) =
        operit_cli::device_catalog::read_desktop_device_registry(defaultRuntimeRoot.clone())
    {
        let response = RuntimeBootstrapReadResponse {
            ok: true,
            value: Some(merged),
            error: None,
        };
        return serde_json::to_string(&response).expect("runtime bootstrap read response must serialize");
    }
    let result = bootstrap::read(&defaultRuntimeRoot);
    let response = match result {
        Ok(value) => RuntimeBootstrapReadResponse {
            ok: true,
            value,
            error: None,
        },
        Err(error) => RuntimeBootstrapReadResponse {
            ok: false,
            value: None,
            error: Some(error),
        },
    };
    serde_json::to_string(&response).expect("runtime bootstrap read response must serialize")
}

/// Writes the native bootstrap record without creating the Runtime.
#[allow(non_snake_case)]
pub fn writeNativeRuntimeBootstrapConfig(defaultRuntimeRoot: PathBuf, content: &str) -> String {
    let result = bootstrap::write(&defaultRuntimeRoot, content);
    let response = match result {
        Ok(()) => RuntimeBootstrapWriteResponse {
            ok: true,
            error: None,
        },
        Err(error) => RuntimeBootstrapWriteResponse {
            ok: false,
            error: Some(error),
        },
    };
    serde_json::to_string(&response).expect("runtime bootstrap write response must serialize")
}
