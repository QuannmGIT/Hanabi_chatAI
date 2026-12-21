fn main() {
    #[cfg(windows)]
    {
        let icon_path = "assets/branding/icon.ico";
        println!("cargo:rerun-if-changed={icon_path}");
        if std::path::Path::new(icon_path).exists() {
            let mut res = winres::WindowsResource::new();
            res.set_icon(icon_path);
            res.set("ProductName", "Sparkle");
            res.set("FileDescription", "Sparkle");
            let _ = res.compile();
        }
    }
}
