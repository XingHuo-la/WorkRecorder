//! .wrtheme 是 ZIP。只在内存中读取约定条目，永远不按包内路径解压到磁盘。
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::io::{Cursor, Read, Write};
use tauri_plugin_dialog::DialogExt;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const IMAGE_LIMIT: usize = 8 * 1024 * 1024;
const META_LIMIT: usize = 128 * 1024;
const TYPES: [&str; 4] = ["png", "jpeg", "webp", "gif"];

fn pack(mut theme: Value) -> Result<Vec<u8>, String> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let mut add = |name: &str, data: &[u8]| -> Result<(), String> {
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        writer
            .start_file(name, options)
            .map_err(|e| e.to_string())?;
        writer.write_all(data).map_err(|e| e.to_string())
    };
    if !theme["colors"].is_object() || !theme["background"].is_object() {
        return Err("主题配置不完整".into());
    }
    let url = theme["background"]["image-url"].take();
    let mut manifest = json!({"format":"WorkRecorder","version":1,"theme":theme});
    if let Some(url) = url.as_str().filter(|v| *v != "none") {
        let (kind, data) = url
            .strip_prefix("data:image/")
            .and_then(|v| v.split_once(";base64,"))
            .filter(|(kind, _)| TYPES.contains(kind))
            .ok_or("请重新选择本地壁纸后导出")?;
        let bytes = STANDARD.decode(data).map_err(|_| "壁纸编码错误")?;
        if bytes.len() > IMAGE_LIMIT {
            return Err("壁纸不能超过 8 MB".into());
        }
        add(&format!("wallpaper.{kind}"), &bytes)?;
        manifest["wallpaper"] = json!(kind);
    }
    let meta = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    if meta.len() > META_LIMIT {
        return Err("主题配置过大".into());
    }
    add("manifest.json", &meta)?;
    Ok(writer.finish().map_err(|e| e.to_string())?.into_inner())
}

fn unpack(bytes: Vec<u8>) -> Result<Value, String> {
    if bytes.len() > IMAGE_LIMIT + 2 * META_LIMIT {
        return Err("主题包过大".into());
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| "无法识别主题包，请检查文件")?;
    let mut read = |name: &str, limit: usize| -> Result<Vec<u8>, String> {
        let file = zip
            .by_name(name)
            .map_err(|_| format!("主题包缺少或无法读取 {name}"))?;
        let mut data = Vec::new();
        file.take(limit as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|_| "主题包已损坏")?;
        if data.len() > limit {
            return Err(format!("{name} 过大"));
        }
        Ok(data)
    };
    let mut meta: Value = serde_json::from_slice(&read("manifest.json", META_LIMIT)?)
        .map_err(|_| "主题包配置格式错误")?;
    if meta["format"] != "WorkRecorder" || meta["version"] != 1 {
        return Err("不支持的主题包版本".into());
    }
    let mut theme = meta["theme"].take();
    if !theme["background"].is_object() {
        return Err("缺少主题背景配置".into());
    }
    theme["background"]["image-url"] = match meta["wallpaper"].as_str() {
        Some(kind) if TYPES.contains(&kind) => {
            let img = read(&format!("wallpaper.{kind}"), IMAGE_LIMIT)?;
            json!(format!("data:image/{kind};base64,{}", STANDARD.encode(img)))
        }
        None => json!("none"),
        _ => return Err("不支持的壁纸格式".into()),
    };
    Ok(theme)
}

#[tauri::command]
pub async fn unpack_theme(data: String) -> Result<Value, String> {
    if data.len() > 12 * 1024 * 1024 {
        return Err("主题包过大".into());
    }
    unpack(STANDARD.decode(data).map_err(|_| "主题包编码错误")?)
}

#[tauri::command]
pub async fn export_theme_pack(app: tauri::AppHandle, theme: Value) -> Result<bool, String> {
    let bytes = pack(theme)?;
    let dest = app
        .dialog()
        .file()
        .add_filter("WorkRecorder 主题", &["wrtheme"])
        .set_file_name("WorkRecorder.wrtheme")
        .blocking_save_file();
    let Some(dest) = dest else { return Ok(false) };
    let mut path = dest.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension("wrtheme");
        if path.exists() {
            return Err("同名主题包已存在，请在保存窗口中选定文件或更换名称".into());
        }
    }
    if !path
        .extension()
        .is_some_and(|x| x.eq_ignore_ascii_case("wrtheme"))
    {
        return Err("文件名须以 .wrtheme 结尾".into());
    }
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable() {
        for image in ["none", "data:image/png;base64,YWJj"] {
            let theme = json!({"name":"紫雾","colors":{},"background":{"image-url":image}});
            assert_eq!(unpack(pack(theme.clone()).unwrap()).unwrap(), theme);
        }
    }
    #[test]
    fn examples_keep_button_settings() {
        let samples: [(&[u8], &str, &str); 2] = [
            (include_bytes!("../../examples/themes/jade.wrtheme"), "satin", "add"),
            (include_bytes!("../../examples/themes/amber.wrtheme"), "raised", "history"),
        ];
        for (bytes, finish, first) in samples {
            let theme = unpack(bytes.to_vec()).unwrap();
            let buttons = &theme["appearance"]["buttons"];
            assert_eq!(buttons["finish"], finish);
            assert_eq!(buttons["groups"]["sheet"]["order"][0], first);
            assert!(buttons["groups"]["sheet"]["items"]["save"]["color"].is_string());
            assert_eq!(unpack(pack(theme.clone()).unwrap()).unwrap(), theme);
        }
    }
    #[test]
    fn press_pack_preserves_frame_and_layout() {
        let bytes = include_bytes!("../../examples/themes/赤墨画报.wrtheme");
        let theme = unpack(bytes.to_vec()).unwrap();
        assert_eq!(theme["appearance"]["frame"], "press");
        let buttons = &theme["appearance"]["buttons"];
        assert_eq!(buttons["finish"], "press");
        assert_eq!(buttons["groups"]["library"]["order"][2], "capture");
        assert_eq!(unpack(pack(theme.clone()).unwrap()).unwrap(), theme);
    }
    #[test]
    fn rejects_external_and_corrupt() {
        assert!(
            pack(json!({"colors":{},"background":{"image-url":"file:///tmp/image.png"}})).is_err()
        );
        assert!(unpack(vec![1, 2, 3]).is_err());
        assert!(unpack(vec![0; IMAGE_LIMIT + 2 * META_LIMIT + 1]).is_err());
    }
}
