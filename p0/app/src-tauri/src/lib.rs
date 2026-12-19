// Arthas Studio Tauri backend (P1).
// Provides a direct HTTP client to the local Arthas HTTP API so the webview never
// hits browser CORS restrictions. Session/task orchestration stays in the frontend
// for P1 and will move here in P2.

use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;

#[cfg(desktop)]
use tauri_plugin_window_state::StateFlags;

const MAX_BODY_BYTES: usize = 16 * 1024 * 1024;
const MAX_HEADER_BYTES: usize = 64 * 1024;

#[derive(Serialize)]
pub struct ArthasHttpResponse {
    status: u16,
    body: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArthasArtifact {
    status: u16,
    size: usize,
    content_type: String,
    data_base64: String,
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    let mut i = 0;
    while i + 3 <= bytes.len() {
        let n = ((bytes[i] as u32) << 16) | ((bytes[i + 1] as u32) << 8) | bytes[i + 2] as u32;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(TABLE[((n >> 6) & 63) as usize] as char);
        out.push(TABLE[(n & 63) as usize] as char);
        i += 3;
    }
    let rem = bytes.len() - i;
    if rem == 1 {
        let n = (bytes[i] as u32) << 16;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push('=');
        out.push('=');
    } else if rem == 2 {
        let n = ((bytes[i] as u32) << 16) | ((bytes[i + 1] as u32) << 8);
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(TABLE[((n >> 6) & 63) as usize] as char);
        out.push('=');
    }
    out
}

fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = text
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if cleaned.len() % 4 != 0 {
        return Err("无效的 Base64 数据（长度不是 4 的倍数）".to_string());
    }
    const fn decode_byte(byte: u8, index: usize) -> Option<u32> {
        match byte {
            b'A'..=b'Z' => Some((byte - b'A') as u32),
            b'a'..=b'z' => Some((byte - b'a') as u32 + 26),
            b'0'..=b'9' => Some((byte - b'0') as u32 + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            b'=' if index >= 2 => Some(0),
            _ => None,
        }
    }
    let mut out = Vec::with_capacity(cleaned.len() / 4 * 3);
    for chunk in cleaned.chunks_exact(4) {
        let mut vals = [0u32; 4];
        for (index, byte) in chunk.iter().enumerate() {
            vals[index] = decode_byte(*byte, index)
                .ok_or_else(|| "无效的 Base64 数据".to_string())?;
        }
        out.push(((vals[0] << 2) | (vals[1] >> 4)) as u8);
        if chunk[2] != b'=' {
            out.push((((vals[1] & 0xf) << 4) | (vals[2] >> 2)) as u8);
        }
        if chunk[3] != b'=' {
            out.push((((vals[2] & 0x3) << 6) | vals[3]) as u8);
        }
    }
    Ok(out)
}

fn safe_download_filename(raw: &str) -> Result<String, String> {
    let name = raw.trim().replace('\\', "/");
    let name = name
        .rsplit('/')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if name.is_empty() || name == "." || name == ".." || name.contains(':') {
        return Err("无效的下载文件名".to_string());
    }
    Ok(name)
}

fn save_download_to_dir(dir: &Path, filename: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let name = safe_download_filename(filename)?;
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("无法创建下载目录 {}：{e}", dir.display()))?;
    let candidate_name = |attempt: usize| -> String {
        if attempt == 0 {
            name.clone()
        } else {
            Path::new(&name)
                .file_stem()
                .map(|stem| {
                    let ext = Path::new(&name)
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| format!(".{e}"))
                        .unwrap_or_default();
                    format!("{} ({attempt}){ext}", stem.to_string_lossy())
                })
                .unwrap_or_else(|| name.clone())
        }
    };
    let mut path = dir.join(candidate_name(0));
    let mut attempt = 1;
    while path.exists() {
        path = dir.join(candidate_name(attempt));
        attempt += 1;
        if attempt > 1000 {
            return Err("下载文件名冲突过多".to_string());
        }
    }
    std::fs::write(&path, bytes)
        .map_err(|e| format!("写入下载文件 {} 失败：{e}", path.display()))?;
    Ok(path)
}

#[tauri::command]
fn save_download(
    app: tauri::AppHandle,
    filename: String,
    content: String,
    is_base64: Option<bool>,
) -> Result<String, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法解析应用数据目录：{e}"))?;
    let downloads = data_dir.join("downloads");
    let bytes = if is_base64.unwrap_or(false) {
        base64_decode(&content)?
    } else {
        content.into_bytes()
    };
    let path = save_download_to_dir(&downloads, &filename, &bytes)?;
    Ok(path.display().to_string())
}

fn encode_url_path_segment(segment: &str) -> String {
    let mut out = String::new();
    for b in segment.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
            out.push(c);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

/// Validate that an artifact path is a flat file under arthas-output/ (no traversal, no nested dirs).
fn validate_artifact_path(path: &str) -> Result<String, String> {
    let normalized = path.trim().replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    let rest = trimmed
        .strip_prefix("arthas-output/")
        .ok_or_else(|| "仅支持下载 arthas-output/ 目录下的文件；其他路径请复制后在目标主机获取".to_string())?;
    if rest.is_empty() || rest.contains('/') || rest.contains("..") || rest.contains(':') {
        return Err("仅支持 arthas-output/ 下的单层文件（不支持子目录或路径穿越）".to_string());
    }
    Ok(rest.to_string())
}

fn read_http_response_with_headers<R: BufRead>(reader: &mut R) -> Result<(u16, String, Vec<u8>), String> {
    let mut status_line = Vec::new();
    let read = reader.read_until(b'\n', &mut status_line).map_err(map_read_error)?;
    if read == 0 {
        return Err("Arthas 返回了空响应".to_string());
    }
    let status_text = String::from_utf8_lossy(&status_line);
    let mut parts = status_text.split_whitespace();
    let protocol = parts.next().unwrap_or("");
    if !protocol.starts_with("HTTP/") {
        return Err(format!("无效的 HTTP 响应：{}", status_text.trim()));
    }
    let status: u16 = parts
        .next()
        .ok_or_else(|| format!("无效的 HTTP 状态行：{}", status_text.trim()))?
        .parse()
        .map_err(|_| format!("无效的 HTTP 状态行：{}", status_text.trim()))?;

    let mut content_length: Option<usize> = None;
    let mut chunked = false;
    let mut content_type = String::new();
    let mut header_bytes = status_line.len();
    loop {
        let mut line = Vec::new();
        let read = reader.read_until(b'\n', &mut line).map_err(map_read_error)?;
        if read == 0 {
            break;
        }
        header_bytes += read;
        if header_bytes > MAX_HEADER_BYTES {
            return Err("Arthas 响应头过大".to_string());
        }
        let text = String::from_utf8_lossy(&line);
        let trimmed = text.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            let name_lower = name.trim().to_ascii_lowercase();
            let value_trimmed = value.trim();
            match name_lower.as_str() {
                "content-length" => content_length = value_trimmed.parse::<usize>().ok(),
                "transfer-encoding" => {
                    chunked = value_trimmed.to_ascii_lowercase().split(',').any(|part| part.trim() == "chunked");
                }
                "content-type" => content_type = value_trimmed.to_string(),
                _ => {}
            }
        }
    }

    let body = if chunked {
        read_chunked(reader)?
    } else if let Some(length) = content_length {
        if length > MAX_BODY_BYTES {
            return Err("响应超过 16 MiB 上限".to_string());
        }
        let mut buf = vec![0u8; length];
        reader.read_exact(&mut buf).map_err(|e| {
            if e.kind() == ErrorKind::UnexpectedEof {
                "响应不完整：连接提前关闭".to_string()
            } else {
                map_read_error(e)
            }
        })?;
        buf
    } else {
        let mut buf = Vec::new();
        let mut limited = reader.take((MAX_BODY_BYTES + 1) as u64);
        limited.read_to_end(&mut buf).map_err(map_read_error)?;
        if buf.len() > MAX_BODY_BYTES {
            return Err("响应超过 16 MiB 上限".to_string());
        }
        buf
    };
    Ok((status, content_type, body))
}

fn http_get_bytes(base_url: &str, path: &str, timeout_ms: u64) -> Result<(u16, String, Vec<u8>), String> {
    let parsed = parse_base_url(base_url)?;
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let addrs: Vec<_> = parsed
        .address
        .to_socket_addrs()
        .map_err(|e| format!("无法解析地址 {}：{e}", parsed.address))?
        .collect();
    let mut stream: Option<TcpStream> = None;
    let mut last_err: Option<std::io::Error> = None;
    for addr in addrs {
        let remaining = remaining_timeout(&deadline)?;
        match TcpStream::connect_timeout(&addr, remaining.min(Duration::from_millis(4000))) {
            Ok(s) => { stream = Some(s); break; }
            Err(e) => last_err = Some(e),
        }
    }
    let mut stream = stream
        .ok_or_else(|| map_connect_error(last_err, &parsed.address, base_url.trim()))?;
    let auth_header = match &parsed.auth {
        Some(value) => format!("Authorization: {value}\r\n"),
        None => String::new(),
    };
    let request = format!(
        "GET {} HTTP/1.1\r\nHost: {}\r\n{}Accept: */*\r\nConnection: close\r\n\r\n",
        path, parsed.authority, auth_header
    );
    stream
        .set_write_timeout(Some(remaining_timeout(&deadline)?))
        .map_err(map_read_error)?;
    stream.write_all(request.as_bytes()).map_err(map_read_error)?;
    stream.flush().map_err(map_read_error)?;
    stream
        .set_read_timeout(Some(remaining_timeout(&deadline)?))
        .map_err(map_read_error)?;
    let mut reader = BufReader::new(stream);
    read_http_response_with_headers(&mut reader)
}

#[tauri::command]
async fn arthas_get_artifact(base_url: String, path: String) -> Result<ArthasArtifact, String> {
    let file = validate_artifact_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let parsed = parse_base_url(&base_url)?;
        let base_path = parsed.path.trim_end_matches("/api");
        let url_path = if base_path.is_empty() {
            format!("/arthas-output/{}", encode_url_path_segment(&file))
        } else {
            format!("{}/arthas-output/{}", base_path, encode_url_path_segment(&file))
        };
        let (status, content_type, bytes) = http_get_bytes(&base_url, &url_path, 30_000)?;
        Ok(ArthasArtifact {
            status,
            size: bytes.len(),
            content_type,
            data_base64: base64_encode(&bytes),
        })
    })
    .await
    .map_err(|e| format!("内部任务失败：{e}"))?
}

#[tauri::command]
async fn arthas_post(
    base_url: String,
    body: serde_json::Value,
    timeout_ms: Option<u64>,
) -> Result<ArthasHttpResponse, String> {
    let timeout = timeout_ms.unwrap_or(15_000).clamp(500, 60_000);
    tauri::async_runtime::spawn_blocking(move || post_json(&base_url, &body, timeout))
        .await
        .map_err(|e| format!("内部任务失败：{e}"))?
}

struct ParsedUrl {
    authority: String,
    address: String,
    path: String,
    /// Optional pre-built Basic Authorization header value (credentials from userinfo).
    auth: Option<String>,
}

fn hex_digit(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_digit(bytes[i + 1]), hex_digit(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_base_url(base_url: &str) -> Result<ParsedUrl, String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    let rest = trimmed.strip_prefix("http://").ok_or_else(|| {
        "仅支持 http:// 地址（Arthas HTTP API 默认 http://127.0.0.1:8563）".to_string()
    })?;
    if rest.is_empty() {
        return Err("Arthas 服务地址为空".to_string());
    }
    let (raw_authority, base_path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if raw_authority.is_empty() {
        return Err("Arthas 服务地址缺少主机名".to_string());
    }
    if raw_authority.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Arthas 服务地址包含非法字符".to_string());
    }
    if base_path.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Arthas 服务路径包含非法字符".to_string());
    }
    // Remote Arthas instances require HTTP Basic auth for non-loopback clients
    // (started with --username/--password). Accept standard URL userinfo:
    // http://user:pass@host:port
    let (auth, authority) = match raw_authority.rsplit_once('@') {
        Some((userinfo, hostport)) => {
            let decoded = percent_decode(userinfo);
            let header = format!("Basic {}", base64_encode(decoded.as_bytes()));
            (Some(header), hostport)
        }
        None => (None, raw_authority),
    };
    if authority.is_empty() {
        return Err("Arthas 服务地址缺少主机名".to_string());
    }

    let address = if authority.starts_with('[') {
        match authority.rfind(']') {
            Some(end) => {
                let after = &authority[end + 1..];
                if after.is_empty() {
                    format!("{authority}:80")
                } else if let Some(port) = after.strip_prefix(':') {
                    port.parse::<u16>()
                        .map_err(|_| "Arthas 服务端口格式不正确".to_string())?;
                    authority.to_string()
                } else {
                    return Err("IPv6 地址格式不正确".to_string());
                }
            }
            None => return Err("IPv6 地址格式不正确".to_string()),
        }
    } else if let Some((_, port)) = authority.rsplit_once(':') {
        if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
            return Err("Arthas 服务端口格式不正确".to_string());
        }
        port.parse::<u16>()
            .map_err(|_| "Arthas 服务端口格式不正确".to_string())?;
        authority.to_string()
    } else {
        format!("{authority}:80")
    };

    let path = if base_path.is_empty() {
        "/api".to_string()
    } else {
        format!("{}/api", base_path.trim_end_matches('/'))
    };

    Ok(ParsedUrl {
        authority: authority.to_string(),
        address,
        path,
        auth,
    })
}

/// Strip URL userinfo so credentials embedded for Basic auth never appear in UI errors.
fn redact_base_url(base_url: &str) -> String {
    let trimmed = base_url.trim();
    let rest = match trimmed.strip_prefix("http://") {
        Some(value) => value,
        None => return trimmed.to_string(),
    };
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    match authority.rsplit_once('@') {
        Some((_, hostport)) => format!("http://{hostport}{path}"),
        None => trimmed.to_string(),
    }
}

fn map_connect_error(err: Option<std::io::Error>, address: &str, base_url: &str) -> String {
    let base_url = redact_base_url(base_url);
    match err {
        Some(e) if e.kind() == ErrorKind::ConnectionRefused => format!(
            "连接被拒绝：请确认目标 JVM 已启动 Arthas，且 {base_url} 的 HTTP 端口可访问"
        ),
        Some(e) if e.kind() == ErrorKind::TimedOut => {
            format!("连接超时：{base_url}（{address}）")
        }
        Some(e) => format!("无法连接 Arthas（{base_url}）：{e}"),
        None => format!("连接超时：{base_url}（{address}）"),
    }
}

fn map_read_error(e: std::io::Error) -> String {
    match e.kind() {
        ErrorKind::TimedOut | ErrorKind::WouldBlock => {
            "请求超时：Arthas 在限定时间内没有返回结果".to_string()
        }
        _ => format!("读取 Arthas 响应失败：{e}"),
    }
}

fn remaining_timeout(deadline: &Instant) -> Result<Duration, String> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        Err("请求超时：Arthas 在限定时间内没有完成响应".to_string())
    } else {
        Ok(remaining)
    }
}

fn read_http_response<R: BufRead>(reader: &mut R) -> Result<(u16, Vec<u8>), String> {
    let mut status_line = Vec::new();
    let read = reader.read_until(b'\n', &mut status_line).map_err(map_read_error)?;
    if read == 0 {
        return Err("Arthas 返回了空响应".to_string());
    }
    let status_text = String::from_utf8_lossy(&status_line);
    let mut parts = status_text.split_whitespace();
    let protocol = parts.next().unwrap_or("");
    if !protocol.starts_with("HTTP/") {
        return Err(format!("无效的 HTTP 响应：{}", status_text.trim()));
    }
    let status: u16 = parts
        .next()
        .ok_or_else(|| format!("无效的 HTTP 状态行：{}", status_text.trim()))?
        .parse()
        .map_err(|_| format!("无效的 HTTP 状态行：{}", status_text.trim()))?;

    let mut content_length: Option<usize> = None;
    let mut chunked = false;
    let mut header_bytes = status_line.len();
    loop {
        let mut line = Vec::new();
        let read = reader.read_until(b'\n', &mut line).map_err(map_read_error)?;
        if read == 0 {
            break;
        }
        header_bytes += read;
        if header_bytes > MAX_HEADER_BYTES {
            return Err("Arthas 响应头过大".to_string());
        }
        let text = String::from_utf8_lossy(&line);
        let trimmed = text.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            let name_lower = name.trim().to_ascii_lowercase();
            let value_trimmed = value.trim();
            match name_lower.as_str() {
                "content-length" => {
                    content_length = value_trimmed.parse::<usize>().ok();
                }
                "transfer-encoding" => {
                    chunked = value_trimmed
                        .to_ascii_lowercase()
                        .split(',')
                        .any(|part| part.trim() == "chunked");
                }
                _ => {}
            }
        }
    }

    let body = if chunked {
        read_chunked(reader)?
    } else if let Some(length) = content_length {
        if length > MAX_BODY_BYTES {
            return Err("Arthas 响应超过 16 MiB 上限".to_string());
        }
        let mut buf = vec![0u8; length];
        reader.read_exact(&mut buf).map_err(|e| {
            if e.kind() == ErrorKind::UnexpectedEof {
                "Arthas 响应不完整：连接提前关闭".to_string()
            } else {
                map_read_error(e)
            }
        })?;
        buf
    } else {
        let mut buf = Vec::new();
        let mut limited = reader.take((MAX_BODY_BYTES + 1) as u64);
        limited.read_to_end(&mut buf).map_err(map_read_error)?;
        if buf.len() > MAX_BODY_BYTES {
            return Err("Arthas 响应超过 16 MiB 上限".to_string());
        }
        buf
    };

    Ok((status, body))
}

fn read_chunked<R: BufRead>(reader: &mut R) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let mut size_line = Vec::new();
        let read = reader.read_until(b'\n', &mut size_line).map_err(map_read_error)?;
        if read == 0 {
            return Err("chunked 响应意外结束".to_string());
        }
        let text = String::from_utf8_lossy(&size_line);
        let size_part = text.trim().split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_part, 16)
            .map_err(|_| format!("无效的 chunk 长度：{size_part}"))?;
        if size == 0 {
            loop {
                let mut trailer = Vec::new();
                let read = reader.read_until(b'\n', &mut trailer).map_err(map_read_error)?;
                if read == 0 || trailer == b"\r\n" || trailer == b"\n" {
                    break;
                }
            }
            break;
        }
        if out.len().saturating_add(size) > MAX_BODY_BYTES {
            return Err("Arthas 响应超过 16 MiB 上限".to_string());
        }
        let start = out.len();
        out.resize(start + size, 0);
        reader.read_exact(&mut out[start..]).map_err(|e| {
            if e.kind() == ErrorKind::UnexpectedEof {
                "chunked 响应不完整".to_string()
            } else {
                map_read_error(e)
            }
        })?;
        let mut crlf = Vec::new();
        let read = reader.read_until(b'\n', &mut crlf).map_err(map_read_error)?;
        if read == 0 {
            return Err("chunked 响应不完整".to_string());
        }
    }
    Ok(out)
}

fn post_json(
    base_url: &str,
    body: &serde_json::Value,
    timeout_ms: u64,
) -> Result<ArthasHttpResponse, String> {
    let parsed = parse_base_url(base_url)?;
    let payload = serde_json::to_vec(body).map_err(|e| format!("请求序列化失败：{e}"))?;
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);

    let addrs: Vec<_> = parsed
        .address
        .to_socket_addrs()
        .map_err(|e| format!("无法解析地址 {}：{e}", parsed.address))?
        .collect();
    if addrs.is_empty() {
        return Err(format!("无法解析地址 {}", parsed.address));
    }

    let mut stream: Option<TcpStream> = None;
    let mut last_err: Option<std::io::Error> = None;
    for addr in addrs {
        let remaining = remaining_timeout(&deadline)?;
        match TcpStream::connect_timeout(&addr, remaining.min(Duration::from_millis(4000))) {
            Ok(s) => {
                stream = Some(s);
                break;
            }
            Err(e) => last_err = Some(e),
        }
    }
    let mut stream =
        stream.ok_or_else(|| map_connect_error(last_err, &parsed.address, base_url.trim()))?;

    let auth_header = match &parsed.auth {
        Some(value) => format!("Authorization: {value}\r\n"),
        None => String::new(),
    };
    let request_head = format!(
        "POST {} HTTP/1.1\r\nHost: {}\r\n{}Content-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        parsed.path,
        parsed.authority,
        auth_header,
        payload.len()
    );

    stream
        .set_write_timeout(Some(remaining_timeout(&deadline)?))
        .map_err(|e| format!("设置写超时失败：{e}"))?;
    stream
        .write_all(request_head.as_bytes())
        .and_then(|_| stream.write_all(&payload))
        .and_then(|_| stream.flush())
        .map_err(|e| match e.kind() {
            ErrorKind::TimedOut | ErrorKind::WouldBlock => {
                "请求超时：发送请求超时".to_string()
            }
            _ => format!("向 Arthas 发送请求失败：{e}"),
        })?;

    stream
        .set_read_timeout(Some(remaining_timeout(&deadline)?))
        .map_err(|e| format!("设置读超时失败：{e}"))?;
    let mut reader = BufReader::new(stream);
    let (status, body_bytes) = read_http_response(&mut reader)?;
    Ok(ArthasHttpResponse {
        status,
        body: String::from_utf8_lossy(&body_bytes).into_owned(),
    })
}

// ---------- P1.5: local JVM discovery + automatic Arthas attach ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct JavaProcess {
    pid: u32,
    name: String,
    main: String,
    args: String,
    kind: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct JavaProcessList {
    java_home: Option<String>,
    processes: Vec<JavaProcess>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachResult {
    pid: u32,
    base_url: String,
    http_port: u16,
    telnet_port: Option<u16>,
    version: String,
    reused: bool,
    launcher_pid: Option<u32>,
}

#[derive(Clone)]
struct ManagedAttach {
    pid: u32,
    base_url: String,
    http_port: u16,
}

#[derive(Default)]
struct AttachManager {
    lock: Mutex<()>,
    children: Mutex<HashMap<u32, Child>>,
    active: Mutex<Option<ManagedAttach>>,
}

fn tool_exe_name(tool: &str) -> String {
    if cfg!(windows) {
        format!("{tool}.exe")
    } else {
        tool.to_string()
    }
}

fn find_jdk_tool(tool: &str) -> Option<PathBuf> {
    let exe = tool_exe_name(tool);
    for var in ["ARTHAS_STUDIO_JAVA_HOME", "JAVA_HOME"] {
        if let Ok(home) = std::env::var(var) {
            let trimmed = home.trim();
            if !trimmed.is_empty() {
                let candidate = PathBuf::from(trimmed).join("bin").join(&exe);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(&exe);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    // Local development fallback: scan a configurable JDK root (E:\MyDevelopTool\jdk by default).
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(root) = std::env::var("ARTHAS_STUDIO_JDK_ROOT") {
        if !root.trim().is_empty() {
            roots.push(PathBuf::from(root));
        }
    }
    roots.push(PathBuf::from(r"E:\MyDevelopTool\jdk"));
    for root in roots {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        let mut dirs: Vec<PathBuf> = entries
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|path| path.is_dir())
            .collect();
        dirs.sort();
        dirs.reverse();
        for dir in dirs {
            let candidate = dir.join("bin").join(&exe);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn legacy_arthas_lib_dir() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let dir = PathBuf::from(home).join(".arthas").join("lib");
    dir.is_dir().then_some(dir)
}

fn has_arthas_distribution(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        entry.path().join("arthas").join("arthas-core.jar").is_file()
    })
}

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_all(&from, &to)?;
        } else if file_type.is_file() {
            std::fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

/// Seed `<install>/app-data/arthas-lib` from the legacy `~/.arthas/lib` cache.
///
/// arthas-boot queries the remote repository when ARTHAS_LIB_DIR has no local version,
/// which can take much longer than the 25s attach timeout (or hang offline). Copying the
/// existing cache keeps the first attach fast while still keeping all data next to the app.
fn ensure_arthas_lib_cache(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    if has_arthas_distribution(dir) {
        return Ok(());
    }
    if let Some(legacy) = legacy_arthas_lib_dir() {
        copy_dir_all(&legacy, dir)?;
    }
    Ok(())
}

/// Strip the Windows verbatim (\\?\) prefix so Java can load classes from the
/// Arthas distribution under ARTHAS_LIB_DIR. app_data_dir() is canonicalized and
/// therefore often carries this prefix; arthas-boot turns ARTHAS_LIB_DIR into a
/// classpath entry, and the JVM fails to resolve \\?\ paths (ClassNotFoundException
/// com.taobao.arthas.core.Arthas -> attach fail, exit code 1).
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            if let Some(unc) = rest.strip_prefix("UNC\\") {
                return PathBuf::from(format!(r"\\{unc}"));
            }
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

fn find_boot_jar_beside(exe_dir: &Path) -> Option<PathBuf> {
    let candidates = [
        exe_dir.join("resources").join("arthas-boot.jar"),
        exe_dir.join("arthas-boot.jar"),
        exe_dir.join("tools").join("arthas-boot.jar"),
        exe_dir
            .join("..")
            .join("..")
            .join("..")
            .join("..")
            .join("tools")
            .join("arthas-boot.jar"),
    ];
    candidates.into_iter().find(|path| path.is_file())
}

fn find_boot_jar() -> Option<PathBuf> {
    if let Ok(value) = std::env::var("ARTHAS_STUDIO_BOOT_JAR") {
        let path = PathBuf::from(value.trim());
        if path.is_file() {
            return Some(path);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if let Some(found) = find_boot_jar_beside(dir) {
                return Some(found);
            }
        }
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("arthas-boot.jar"),
    );
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("tools")
            .join("arthas-boot.jar"),
    );
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("tools").join("arthas-boot.jar"));
        candidates.push(cwd.join("resources").join("arthas-boot.jar"));
        candidates.push(cwd.join("..").join("tools").join("arthas-boot.jar"));
    }
    candidates.into_iter().find(|path| path.is_file())
}

fn truncate_chars(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        text.to_string()
    } else {
        let mut out: String = text.chars().take(max).collect();
        out.push('…');
        out
    }
}

fn split_jps_main_args(rest: &str) -> (&str, &str) {
    let first = rest.split_whitespace().next().unwrap_or("");
    let first_lower = first.to_ascii_lowercase();
    let looks_like_path = first.contains('/') || first.contains('\\') || first_lower.ends_with(".jar");
    if looks_like_path {
        if let Some(idx) = rest.find(".jar") {
            let end = idx + 4;
            if end == rest.len() || rest[end..].starts_with(char::is_whitespace) {
                return (rest[..end].trim(), rest[end..].trim());
            }
        }
    }
    match rest.split_once(char::is_whitespace) {
        Some((first, remainder)) => (first.trim(), remainder.trim()),
        None => (rest, ""),
    }
}

fn parse_jps_output(stdout: &str) -> Vec<JavaProcess> {
    let mut known: Vec<JavaProcess> = Vec::new();
    let mut unknown: Vec<JavaProcess> = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let pid = match parts.next().and_then(|value| value.parse::<u32>().ok()) {
            Some(pid) => pid,
            None => continue,
        };
        let rest = parts.next().unwrap_or("").trim();
        let (main, args) = split_jps_main_args(rest);
        let lower_main = main.to_ascii_lowercase();
        let lower_args = args.to_ascii_lowercase();
        if lower_main.contains("sun.tools.jps")
            || lower_main.contains("jdk.jcmd")
            || lower_main.ends_with("jps")
            || lower_main.contains("arthas-boot.jar")
            || lower_args.contains("arthas-boot.jar")
        {
            continue;
        }
        let (kind, name) = if main.is_empty() {
            ("unknown", "Java 进程".to_string())
        } else if lower_main.ends_with(".jar") {
            let base = Path::new(main)
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or(main);
            ("jar", base.to_string())
        } else {
            ("class", main.to_string())
        };
        let process = JavaProcess {
            pid,
            name: truncate_chars(&name, 120),
            main: truncate_chars(main, 260),
            args: truncate_chars(args, 420),
            kind: kind.to_string(),
        };
        if kind == "unknown" {
            unknown.push(process);
        } else {
            known.push(process);
        }
    }
    known.extend(unknown);
    known
}

fn list_java_processes_blocking() -> Result<JavaProcessList, String> {
    let jps = find_jdk_tool("jps").ok_or_else(|| {
        "未找到 jps：请确认已安装 JDK，并将 JAVA_HOME/bin 或 jps 加入 PATH（也可设置 ARTHAS_STUDIO_JAVA_HOME）。"
            .to_string()
    })?;
    let mut command = Command::new(&jps);
    command.arg("-lm");
    configure_hidden_command(&mut command);
    let output = command
        .output()
        .map_err(|e| format!("执行 jps 失败：{e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("jps 返回错误：{}", stderr.trim()));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let java_home = jps
        .parent()
        .and_then(|bin| bin.parent())
        .map(|path| path.to_string_lossy().into_owned());
    Ok(JavaProcessList {
        java_home,
        processes: parse_jps_output(&stdout),
    })
}

#[tauri::command]
async fn list_java_processes() -> Result<JavaProcessList, String> {
    tauri::async_runtime::spawn_blocking(list_java_processes_blocking)
        .await
        .map_err(|e| format!("内部任务失败：{e}"))?
}

fn configure_hidden_command(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
}

fn tcp_port_open(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(180)).is_ok()
}

fn is_port_free(port: u16) -> bool {
    TcpListener::bind(("127.0.0.1", port)).is_ok()
}

fn version_from_exec_response(body: &str) -> Option<String> {
    let json: serde_json::Value = serde_json::from_str(body).ok()?;
    if json.get("state").and_then(|v| v.as_str()) != Some("SUCCEEDED") {
        return None;
    }
    let results = json.get("body")?.get("results")?.as_array()?;
    results
        .iter()
        .find(|item| item.get("type").and_then(|v| v.as_str()) == Some("version"))
        .and_then(|item| item.get("version"))
        .and_then(|v| v.as_str())
        .map(|v| v.to_string())
}

fn session_pid_from_exec_response(body: &str) -> Option<u32> {
    let json: serde_json::Value = serde_json::from_str(body).ok()?;
    let results = json.get("body")?.get("results")?.as_array()?;
    results
        .iter()
        .find(|item| item.get("type").and_then(|v| v.as_str()) == Some("session"))
        .and_then(|item| item.get("javaPid"))
        .and_then(|v| v.as_u64())
        .and_then(|v| u32::try_from(v).ok())
}

fn query_arthas_version(base_url: &str) -> Option<String> {
    let body = serde_json::json!({ "action": "exec", "command": "version", "execTimeout": "2000" });
    let response = post_json(base_url, &body, 1500).ok()?;
    if !(200..300).contains(&response.status) {
        return None;
    }
    version_from_exec_response(&response.body)
}

fn probe_arthas_pid(port: u16, pid: u32) -> bool {
    if !tcp_port_open(port) {
        return false;
    }
    let base_url = format!("http://127.0.0.1:{port}");
    let body = serde_json::json!({ "action": "exec", "command": "session", "execTimeout": "1500" });
    let Ok(response) = post_json(&base_url, &body, 1800) else {
        return false;
    };
    if !(200..300).contains(&response.status) {
        return false;
    }
    session_pid_from_exec_response(&response.body) == Some(pid)
}

fn find_existing_arthas_for_pid(pid: u32) -> Option<u16> {
    (8563u16..=8575).find(|port| probe_arthas_pid(*port, pid))
}

fn stop_managed(state: &AttachManager) {
    let prev = state
        .active
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    let Some(prev) = prev else { return };
    // If the target JVM has already exited or the HTTP server is unreachable, skip the stop request
    // so window close never blocks on a dead endpoint.
    let reachable = tcp_port_open(prev.http_port);
    if reachable {
        let body = serde_json::json!({ "action": "exec", "command": "stop", "execTimeout": "1000" });
        let _ = post_json(&prev.base_url, &body, 1400);
    }
    if let Ok(mut children) = state.children.lock() {
        if let Some(mut child) = children.remove(&prev.pid) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    if reachable {
        std::thread::sleep(Duration::from_millis(250));
    }
}

fn attach_jvm_blocking(app: &tauri::AppHandle, pid: u32) -> Result<AttachResult, String> {
    if pid == 0 {
        return Err("无效的进程 PID".to_string());
    }
    let state = app.state::<AttachManager>();
    let _guard = state.lock.lock().unwrap_or_else(|e| e.into_inner());

    // Reuse the attach launched by this app if it still serves the same PID.
    {
        let active = state
            .active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        if let Some(prev) = active {
            if prev.pid == pid && probe_arthas_pid(prev.http_port, pid) {
                let version =
                    query_arthas_version(&prev.base_url).unwrap_or_else(|| "unknown".to_string());
                return Ok(AttachResult {
                    pid,
                    base_url: prev.base_url,
                    http_port: prev.http_port,
                    telnet_port: None,
                    version,
                    reused: true,
                    launcher_pid: None,
                });
            }
        }
    }

    // Reuse an externally started Arthas HTTP server already attached to this PID.
    if let Some(port) = find_existing_arthas_for_pid(pid) {
        let active_pid = state
            .active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|a| a.pid);
        if active_pid.is_some() && active_pid != Some(pid) {
            stop_managed(&state);
        }
        let base_url = format!("http://127.0.0.1:{port}");
        let version = query_arthas_version(&base_url).unwrap_or_else(|| "unknown".to_string());
        return Ok(AttachResult {
            pid,
            base_url,
            http_port: port,
            telnet_port: None,
            version,
            reused: true,
            launcher_pid: None,
        });
    }

    let java = find_jdk_tool("java").ok_or_else(|| {
        "未找到 java：请确认已安装 JDK，并设置 JAVA_HOME 或将 java 加入 PATH。".to_string()
    })?;
    let boot_jar = find_boot_jar().ok_or_else(|| {
        "未找到 arthas-boot.jar：请设置 ARTHAS_STUDIO_BOOT_JAR，或保留 p0/tools/arthas-boot.jar。"
            .to_string()
    })?;

    let http_port = (8563u16..=8575)
        .find(|port| is_port_free(*port))
        .ok_or_else(|| "没有可用的 Arthas HTTP 端口（8563–8575 均被占用）".to_string())?;
    let telnet_port = (3658u16..=3688)
        .find(|port| is_port_free(*port))
        .ok_or_else(|| "没有可用的 Arthas Telnet 端口（3658–3688 均被占用）".to_string())?;

    let mut command = Command::new(&java);
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法解析应用数据目录：{e}"))?;
    let arthas_lib_dir = strip_verbatim_prefix(&app_data_dir.join("arthas-lib"));
    ensure_arthas_lib_cache(&arthas_lib_dir)
        .map_err(|e| format!("无法准备 Arthas 缓存目录 {}：{e}", arthas_lib_dir.display()))?;
    command.env("ARTHAS_LIB_DIR", &arthas_lib_dir);
    command
        .arg("-jar")
        .arg(&boot_jar)
        .arg("--attach-only")
        .arg("--http-port")
        .arg(http_port.to_string())
        .arg("--telnet-port")
        .arg(telnet_port.to_string())
        .arg(pid.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut command);

    let child = command
        .spawn()
        .map_err(|e| format!("启动 Arthas 附加进程失败：{e}"))?;
    let launcher_pid = child.id();
    state
        .children
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(pid, child);

    let base_url = format!("http://127.0.0.1:{http_port}");
    let deadline = Instant::now() + Duration::from_secs(25);
    let mut version: Option<String> = None;
    let mut failure: Option<String> = None;

    while Instant::now() < deadline {
        let exited = {
            let mut children = state.children.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(child) = children.get_mut(&pid) {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        if status.success() {
                            children.remove(&pid);
                            None
                        } else {
                            let mut output = String::new();
                            if let Some(mut out) = child.stdout.take() {
                                out.read_to_string(&mut output).ok();
                            }
                            if let Some(mut err) = child.stderr.take() {
                                err.read_to_string(&mut output).ok();
                            }
                            children.remove(&pid);
                            let detail = output.trim();
                            Some(if detail.is_empty() {
                                format!("Arthas 附加进程提前退出（{status}）")
                            } else {
                                format!("Arthas 附加进程提前退出（{status}）：{detail}")
                            })
                        }
                    }
                    _ => None,
                }
            } else {
                None
            }
        };
        if let Some(reason) = exited {
            failure = Some(reason);
            break;
        }
        if let Some(found) = query_arthas_version(&base_url) {
            version = Some(found);
            break;
        }
        std::thread::sleep(Duration::from_millis(350));
    }

    let Some(version) = version else {
        if let Ok(mut children) = state.children.lock() {
            if let Some(mut child) = children.remove(&pid) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
        let reason = failure.unwrap_or_else(|| {
            "等待 Arthas HTTP API 超时（25 秒）。请确认目标 JVM 允许 Attach，且端口未被占用。"
                .to_string()
        });
        return Err(reason);
    };

    // Only stop the previously managed attach after the new target is ready, so a failed switch
    // leaves the existing connection untouched.
    stop_managed(&state);
    *state.active.lock().unwrap_or_else(|e| e.into_inner()) = Some(ManagedAttach {
        pid,
        base_url: base_url.clone(),
        http_port,
    });

    Ok(AttachResult {
        pid,
        base_url,
        http_port,
        telnet_port: Some(telnet_port),
        version,
        reused: false,
        launcher_pid: Some(launcher_pid),
    })
}

#[tauri::command]
async fn attach_jvm(app: tauri::AppHandle, pid: u32) -> Result<AttachResult, String> {
    tauri::async_runtime::spawn_blocking(move || attach_jvm_blocking(&app, pid))
        .await
        .map_err(|e| format!("内部任务失败：{e}"))?
}

// ---------- Remote access: SSH local port forwarding for the Arthas HTTP API ----------

static TUNNEL_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SshTunnelConfig {
    /// SSH server host, optionally in `user@host` form.
    host: String,
    #[serde(default)]
    ssh_port: Option<u16>,
    #[serde(default)]
    user: Option<String>,
    #[serde(default)]
    remote_port: Option<u16>,
    #[serde(default)]
    local_port: Option<u16>,
    #[serde(default)]
    key_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SshTunnelInfo {
    tunnel_id: String,
    local_port: u16,
    base_url: String,
    ssh_port: u16,
    remote_port: u16,
    ssh_host: String,
    ssh_user: Option<String>,
}

struct TunnelEntry {
    child: Child,
    base_url: String,
}

#[derive(Default)]
struct TunnelManager {
    entries: Mutex<HashMap<String, TunnelEntry>>,
}

fn find_ssh_client() -> Option<PathBuf> {
    if let Ok(value) = std::env::var("ARTHAS_STUDIO_SSH") {
        let path = PathBuf::from(value.trim());
        if path.is_file() {
            return Some(path);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(tool_exe_name("ssh"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    let fallbacks = if cfg!(windows) {
        vec![
            PathBuf::from(r"C:\Windows\System32\OpenSSH\ssh.exe"),
            PathBuf::from(r"C:\Program Files\OpenSSH\ssh.exe"),
        ]
    } else {
        vec![PathBuf::from("/usr/bin/ssh"), PathBuf::from("/usr/local/bin/ssh")]
    };
    fallbacks.into_iter().find(|path| path.is_file())
}

fn pick_free_loopback_port() -> Option<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).ok()?;
    listener.local_addr().ok().map(|addr| addr.port())
}

fn validate_ssh_token(value: &str, label: &str) -> Result<(), String> {
    if value.is_empty() {
        return Err(format!("{label}不能为空"));
    }
    if value.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(format!("{label}包含非法字符"));
    }
    if value.starts_with('-') {
        return Err(format!("{label}格式不正确"));
    }
    Ok(())
}

fn build_ssh_tunnel_args(config: &SshTunnelConfig, local_port: u16) -> Result<Vec<String>, String> {
    let host = config.host.trim();
    validate_ssh_token(host, "SSH 服务器地址")?;
    let user = config.user.as_deref().map(str::trim).unwrap_or("");
    if !user.is_empty() {
        validate_ssh_token(user, "SSH 用户名")?;
    }
    let ssh_port = config.ssh_port.unwrap_or(22);
    if ssh_port == 0 {
        return Err("SSH 端口无效".to_string());
    }
    let remote_port = config.remote_port.unwrap_or(8563);
    if remote_port == 0 {
        return Err("远程 Arthas HTTP 端口无效".to_string());
    }
    let mut args: Vec<String> = vec![
        "-N".to_string(),
        "-L".to_string(),
        format!("127.0.0.1:{local_port}:127.0.0.1:{remote_port}"),
        "-p".to_string(),
        ssh_port.to_string(),
        "-o".to_string(),
        "ExitOnForwardFailure=yes".to_string(),
        "-o".to_string(),
        "BatchMode=yes".to_string(),
        "-o".to_string(),
        "StrictHostKeyChecking=accept-new".to_string(),
        "-o".to_string(),
        "ServerAliveInterval=30".to_string(),
        "-o".to_string(),
        "ServerAliveCountMax=3".to_string(),
        "-o".to_string(),
        "ConnectTimeout=10".to_string(),
    ];
    if let Some(key) = config.key_path.as_deref().map(str::trim) {
        if !key.is_empty() {
            if !Path::new(key).is_file() {
                return Err(format!("未找到 SSH 私钥文件：{key}"));
            }
            args.push("-i".to_string());
            args.push(key.to_string());
        }
    }
    let destination = if host.contains('@') {
        if user.is_empty() {
            host.to_string()
        } else {
            let host_part = host.rsplit_once('@').map(|(_, h)| h).unwrap_or(host);
            format!("{user}@{host_part}")
        }
    } else if user.is_empty() {
        host.to_string()
    } else {
        format!("{user}@{host}")
    };
    args.push(destination);
    Ok(args)
}

fn ssh_tunnel_failure_hint(detail: &str) -> &'static str {
    if detail.contains("Permission denied") || detail.contains("BatchMode") {
        "（当前使用免密登录：请填写私钥路径，或在 ~/.ssh/config、ssh-agent 中配置好密钥；不支持在弹窗里输入密码）"
    } else if detail.contains("Host key verification failed")
        || detail.contains("REMOTE HOST IDENTIFICATION HAS CHANGED")
    {
        "（请检查 ~/.ssh/known_hosts 中该主机指纹是否变化）"
    } else if detail.contains("Connection refused")
        || detail.contains("Connection timed out")
        || detail.contains("Could not resolve")
        || detail.contains("Name or service not known")
    {
        "（请确认 SSH 服务器地址与端口可达）"
    } else {
        ""
    }
}

fn start_ssh_tunnel_blocking(
    state: &TunnelManager,
    config: SshTunnelConfig,
) -> Result<SshTunnelInfo, String> {
    let ssh = find_ssh_client().ok_or_else(|| {
        "未找到 ssh 客户端：请安装 OpenSSH 客户端（Windows 可在「设置 → 可选功能」安装），或设置环境变量 ARTHAS_STUDIO_SSH 指向 ssh.exe".to_string()
    })?;
    let local_port = match config.local_port {
        Some(0) | None => pick_free_loopback_port().ok_or_else(|| "无法分配本地空闲端口".to_string())?,
        Some(port) => {
            if !is_port_free(port) {
                return Err(format!("本地端口 127.0.0.1:{port} 已被占用"));
            }
            port
        }
    };
    let args = build_ssh_tunnel_args(&config, local_port)?;
    let ssh_host = config.host.trim().to_string();
    let ssh_user = config
        .user
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string());
    let ssh_port = config.ssh_port.unwrap_or(22);
    let remote_port = config.remote_port.unwrap_or(8563);

    let mut command = Command::new(&ssh);
    command
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut command);
    let mut child = command
        .spawn()
        .map_err(|e| format!("启动 SSH 隧道失败（{}）：{e}", ssh.display()))?;

    let deadline = Instant::now() + Duration::from_secs(15);
    let ready_addr = SocketAddr::from(([127, 0, 0, 1], local_port));
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut detail = String::new();
                if let Some(mut err) = child.stderr.take() {
                    err.read_to_string(&mut detail).ok();
                }
                let detail = detail.trim();
                let hint = ssh_tunnel_failure_hint(detail);
                return Err(if detail.is_empty() {
                    format!("SSH 隧道启动失败（{status}）")
                } else {
                    format!("SSH 隧道启动失败（{status}）：{detail}{hint}")
                });
            }
            Ok(None) => {}
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("等待 SSH 隧道进程失败：{e}"));
            }
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("等待 SSH 隧道就绪超时（15 秒）：请确认 SSH 服务器地址、端口与登录方式".to_string());
        }
        if TcpStream::connect_timeout(&ready_addr, Duration::from_millis(250)).is_ok() {
            let tunnel_id = format!("ssh-{}", TUNNEL_SEQ.fetch_add(1, Ordering::Relaxed));
            let base_url = format!("http://127.0.0.1:{local_port}");
            let mut entries = state.entries.lock().unwrap_or_else(|e| e.into_inner());
            entries.insert(
                tunnel_id.clone(),
                TunnelEntry {
                    child,
                    base_url: base_url.clone(),
                },
            );
            return Ok(SshTunnelInfo {
                tunnel_id,
                local_port,
                base_url,
                ssh_port,
                remote_port,
                ssh_host,
                ssh_user,
            });
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

fn stop_ssh_tunnel(state: &TunnelManager, tunnel_id: &str) {
    let mut entries = state.entries.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut entry) = entries.remove(tunnel_id) {
        let _ = entry.child.kill();
        let _ = entry.child.wait();
    }
}

fn stop_all_tunnels(state: &TunnelManager) {
    let mut entries = state.entries.lock().unwrap_or_else(|e| e.into_inner());
    for (_, mut entry) in entries.drain() {
        let _ = entry.child.kill();
        let _ = entry.child.wait();
    }
}

fn base_url_owned_by_tunnel(state: &TunnelManager, base_url: &str) -> bool {
    let normalized = base_url.trim().trim_end_matches('/');
    let entries = state.entries.lock().unwrap_or_else(|e| e.into_inner());
    entries
        .values()
        .any(|entry| entry.base_url.trim_end_matches('/') == normalized)
}

#[tauri::command]
async fn ssh_tunnel_start(
    app: tauri::AppHandle,
    config: SshTunnelConfig,
) -> Result<SshTunnelInfo, String> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<TunnelManager>();
        start_ssh_tunnel_blocking(state.inner(), config)
    })
    .await
    .map_err(|e| format!("内部任务失败：{e}"))?
}

#[tauri::command]
async fn ssh_tunnel_stop(app: tauri::AppHandle, tunnel_id: String) -> Result<(), String> {
    let state = app.state::<TunnelManager>();
    stop_ssh_tunnel(state.inner(), &tunnel_id);
    Ok(())
}

fn port_from_base_url(base_url: &str) -> Option<u16> {
    let parsed = parse_base_url(base_url).ok()?;
    let (_, port) = parsed.address.rsplit_once(':')?;
    port.parse::<u16>().ok()
}

fn stop_arthas_endpoint(base_url: &str) {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return;
    }
    if let Some(port) = port_from_base_url(trimmed) {
        if !tcp_port_open(port) {
            return;
        }
    }
    let body = serde_json::json!({ "action": "exec", "command": "stop", "execTimeout": "1000" });
    let _ = post_json(trimmed, &body, 1400);
    std::thread::sleep(Duration::from_millis(150));
}

#[tauri::command]
async fn shutdown_app(app: tauri::AppHandle, base_url: Option<String>) -> Result<(), String> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        {
            let state = handle.state::<AttachManager>();
            stop_managed(state.inner());
        }
        let tunnel_state = handle.state::<TunnelManager>();
        // A connection routed through an app-managed SSH tunnel targets a remote
        // Arthas instance: never send "stop" to it, only tear down the tunnel.
        let local_endpoint = base_url.filter(|url| {
            !base_url_owned_by_tunnel(tunnel_state.inner(), url)
        });
        stop_all_tunnels(tunnel_state.inner());
        if let Some(url) = local_endpoint {
            stop_arthas_endpoint(&url);
        }
        handle.exit(0);
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(AttachManager::default())
        .manage(TunnelManager::default())
        .plugin(tauri_plugin_opener::init());
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_state_flags(StateFlags::SIZE | StateFlags::MAXIMIZED)
            .build(),
    );
    let app = builder
        .invoke_handler(tauri::generate_handler![
            arthas_post,
            arthas_get_artifact,
            save_download,
            list_java_processes,
            attach_jvm,
            ssh_tunnel_start,
            ssh_tunnel_stop,
            shutdown_app
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let state = window.app_handle().state::<AttachManager>();
                stop_managed(state.inner());
                let tunnels = window.app_handle().state::<TunnelManager>();
                stop_all_tunnels(tunnels.inner());
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Arthas Studio");
    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = app_handle.state::<AttachManager>();
            stop_managed(state.inner());
            let tunnels = app_handle.state::<TunnelManager>();
            stop_all_tunnels(tunnels.inner());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn parses_base_urls() {
        let p = parse_base_url("http://127.0.0.1:8563").unwrap();
        assert_eq!(p.authority, "127.0.0.1:8563");
        assert_eq!(p.address, "127.0.0.1:8563");
        assert_eq!(p.path, "/api");

        let p = parse_base_url("http://localhost:8563/base/").unwrap();
        assert_eq!(p.address, "localhost:8563");
        assert_eq!(p.path, "/base/api");

        let p = parse_base_url("http://localhost").unwrap();
        assert_eq!(p.address, "localhost:80");
        assert!(p.auth.is_none());

        // Remote Arthas Basic auth embedded as URL userinfo.
        let p = parse_base_url("http://admin:secret@10.0.0.5:8563").unwrap();
        assert_eq!(p.authority, "10.0.0.5:8563");
        assert_eq!(p.address, "10.0.0.5:8563");
        assert_eq!(p.path, "/api");
        assert_eq!(p.auth, Some(format!("Basic {}", base64_encode(b"admin:secret"))));

        let p = parse_base_url("http://ad%40min:p%40ss@10.0.0.5:8563/base/").unwrap();
        assert_eq!(p.authority, "10.0.0.5:8563");
        assert_eq!(p.address, "10.0.0.5:8563");
        assert_eq!(p.path, "/base/api");
        assert_eq!(p.auth, Some(format!("Basic {}", base64_encode(b"ad@min:p@ss"))));

        assert!(parse_base_url("https://127.0.0.1:8563").is_err());
        assert!(parse_base_url("http://127.0.0.1:notaport").is_err());
    }

    #[test]
    fn redacts_credentials_from_display_urls() {
        assert_eq!(redact_base_url("http://admin:secret@10.0.0.5:8563"), "http://10.0.0.5:8563");
        assert_eq!(redact_base_url("http://admin:secret@10.0.0.5:8563/base/"), "http://10.0.0.5:8563/base/");
        assert_eq!(redact_base_url("http://10.0.0.5:8563"), "http://10.0.0.5:8563");
        assert_eq!(redact_base_url(" http://user@host:1 "), "http://host:1");
    }

    #[test]
    fn reads_content_length_response() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\n\r\nhello world";
        let mut reader = BufReader::new(Cursor::new(&raw[..]));
        let (status, body) = read_http_response(&mut reader).unwrap();
        assert_eq!(status, 200);
        assert_eq!(String::from_utf8(body).unwrap(), "hello world");
    }

    #[test]
    fn reads_chunked_response() {
        let raw = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n";
        let mut reader = BufReader::new(Cursor::new(&raw[..]));
        let (status, body) = read_http_response(&mut reader).unwrap();
        assert_eq!(status, 200);
        assert_eq!(String::from_utf8(body).unwrap(), "hello world");
    }

    #[test]
    fn keeps_non_2xx_status_and_body() {
        let raw = b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 4\r\n\r\ndeny";
        let mut reader = BufReader::new(Cursor::new(&raw[..]));
        let (status, body) = read_http_response(&mut reader).unwrap();
        assert_eq!(status, 401);
        assert_eq!(String::from_utf8(body).unwrap(), "deny");
    }

    #[test]
    fn reads_until_eof_without_length() {
        let raw = b"HTTP/1.0 200 OK\r\n\r\nstream body";
        let mut reader = BufReader::new(Cursor::new(&raw[..]));
        let (status, body) = read_http_response(&mut reader).unwrap();
        assert_eq!(status, 200);
        assert_eq!(String::from_utf8(body).unwrap(), "stream body");
    }

    #[test]
    fn parses_jps_output_and_filters_tooling() {
        let sample = "35200 E:\\work\\demo-app.jar --server.port=8080\n28280 jdk.jcmd/sun.tools.jps.Jps -lm\n17496 com.intellij.idea.Main\n999   \n5555 E:\\tools\\arthas-boot.jar --attach-only --http-port 8563 35200\n7777 com.example.App -Xmx1g --flag=value\n8888 E:\\my tools\\demo app.jar --server.port=9090 --flag";
        let list = parse_jps_output(sample);
        assert_eq!(list.len(), 5);
        assert_eq!(list[0].pid, 35200);
        assert_eq!(list[0].name, "demo-app.jar");
        assert_eq!(list[0].kind, "jar");
        assert_eq!(list[0].args, "--server.port=8080");
        assert_eq!(list[1].pid, 17496);
        assert_eq!(list[1].kind, "class");
        assert_eq!(list[2].pid, 7777);
        assert_eq!(list[2].args, "-Xmx1g --flag=value");
        assert_eq!(list[3].pid, 8888);
        assert_eq!(list[3].name, "demo app.jar");
        assert_eq!(list[3].main, "E:\\my tools\\demo app.jar");
        assert_eq!(list[3].args, "--server.port=9090 --flag");
        assert_eq!(list[4].pid, 999);
        assert_eq!(list[4].kind, "unknown");
    }

    #[test]
    fn finds_boot_jar_in_resource_layout() {
        let dir = std::env::temp_dir().join(format!("arthas-studio-test-{}", std::process::id()));
        let resources = dir.join("resources");
        std::fs::create_dir_all(&resources).unwrap();
        let jar = resources.join("arthas-boot.jar");
        std::fs::write(&jar, b"test").unwrap();
        let found = find_boot_jar_beside(&dir);
        assert_eq!(found.as_deref(), Some(jar.as_path()));
        let _ = std::fs::remove_dir_all(&dir);
        // Missing resource dir still looks at sibling tools/ (no panic)
        assert!(find_boot_jar_beside(&dir).is_none());
    }

    #[test]
    fn encodes_base64_and_artifact_paths() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"hello world"), "aGVsbG8gd29ybGQ=");
        assert_eq!(validate_artifact_path("arthas-output/a.jfr").unwrap(), "a.jfr");
        assert_eq!(validate_artifact_path("arthas-output\\b.jfr").unwrap(), "b.jfr");
        assert!(validate_artifact_path("../secret").is_err());
        assert!(validate_artifact_path("arthas-output/sub/a.jfr").is_err());
        assert!(validate_artifact_path("other/a.jfr").is_err());
        assert_eq!(encode_url_path_segment("a b.jfr"), "a%20b.jfr");
    }

    #[test]
    fn parses_arthas_exec_helpers() {
        let version_body = r#"{"state":"SUCCEEDED","body":{"results":[{"type":"version","version":"4.3.6"},{"type":"status","statusCode":0}]}}"#;
        assert_eq!(version_from_exec_response(version_body).as_deref(), Some("4.3.6"));
        assert!(version_from_exec_response(r#"{"state":"FAILED"}"#).is_none());

        let session_body = r#"{"state":"SUCCEEDED","body":{"results":[{"type":"session","javaPid":35200,"sessionId":"abc"},{"type":"status","statusCode":0}]}}"#;
        assert_eq!(session_pid_from_exec_response(session_body), Some(35200));
        assert!(session_pid_from_exec_response("not json").is_none());
    }

    #[test]
    fn builds_ssh_tunnel_forward_args() {
        let config = SshTunnelConfig {
            host: "10.0.0.5".to_string(),
            ssh_port: Some(2222),
            user: Some("deploy".to_string()),
            remote_port: Some(8563),
            local_port: None,
            key_path: None,
        };
        let args = build_ssh_tunnel_args(&config, 18563).unwrap();
        assert!(args.contains(&"-N".to_string()));
        let forward = args.windows(2).find(|pair| pair[0] == "-L").unwrap();
        assert_eq!(forward[1], "127.0.0.1:18563:127.0.0.1:8563");
        let port = args.windows(2).find(|pair| pair[0] == "-p").unwrap();
        assert_eq!(port[1], "2222");
        assert!(args.contains(&"ExitOnForwardFailure=yes".to_string()));
        assert!(args.contains(&"BatchMode=yes".to_string()));
        assert!(args.contains(&"StrictHostKeyChecking=accept-new".to_string()));
        assert_eq!(args.last().unwrap(), "deploy@10.0.0.5");

        // `user@host` in the host field is passed through when no separate user is given.
        let combined = SshTunnelConfig {
            host: "ops@bastion.example.com".to_string(),
            ssh_port: None,
            user: None,
            remote_port: None,
            local_port: None,
            key_path: None,
        };
        let args = build_ssh_tunnel_args(&combined, 18564).unwrap();
        assert_eq!(args.last().unwrap(), "ops@bastion.example.com");
        let forward = args.windows(2).find(|pair| pair[0] == "-L").unwrap();
        assert_eq!(forward[1], "127.0.0.1:18564:127.0.0.1:8563");
        let port = args.windows(2).find(|pair| pair[0] == "-p").unwrap();
        assert_eq!(port[1], "22");

        let invalid_host = SshTunnelConfig {
            host: "bad host".to_string(),
            ..combined.clone()
        };
        assert!(build_ssh_tunnel_args(&invalid_host, 18563).is_err());
        let option_like_host = SshTunnelConfig {
            host: "-oProxyCommand=whoami".to_string(),
            ..combined.clone()
        };
        assert!(build_ssh_tunnel_args(&option_like_host, 18563).is_err());
        let missing_key = SshTunnelConfig {
            key_path: Some("Z:\\definitely-missing\\id_ed25519".to_string()),
            ..combined
        };
        assert!(build_ssh_tunnel_args(&missing_key, 18563).is_err());
    }
}

