# Cursor Codex Connector

Extension cho Cursor/Grok Build để kết nối Codex với 9Router hoặc gateway OpenAI-compatible. Cách khuyến nghị: **dùng Codex ở sidebar và giữ OpenAI BYOK của Cursor ở trạng thái tắt** để tiếp tục dùng Grok/Composer native trong cùng cửa sổ.

## Cài đặt

Trong Cursor, mở Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) → **Extensions: Install from VSIX…** → chọn `cursor-codex-connector.vsix`. Hoặc chạy:

```powershell
cursor --install-extension .\cursor-codex-connector.vsix
```

Cài [Codex IDE extension chính thức](https://developers.openai.com/codex/ide/) (`openai.chatgpt`) nếu chưa có.

## Mở sidebar và tạo route

Trong **Editor Window**, bấm **9Router** (biểu tượng nhánh) trên Activity Bar phía trên sidebar trái. Nếu thanh nằm ngang và đã đầy, mở menu tràn cạnh các biểu tượng Explorer/Extensions rồi chọn **9Router**; có thể ghim mục này. Lệnh **Cursor Codex Connector: Open 9Router Sidebar** là đường mở thay thế.

1. Trong **Connection**, chọn **Set Base URL** (mặc định `http://127.0.0.1:20128/v1`) và **Set API Key** nếu gateway yêu cầu. Key lưu trong SecretStorage riêng cho URL này. **Check 9Router Connection** kiểm tra khả năng đọc catalog.
2. Tùy chọn: **Edit My Cursor Models** để lưu tên/ID bạn thấy trong picker, phân tách bằng dấu phẩy. Danh sách này được ưu tiên khi tạo route; danh sách tham khảo đi kèm được ghi nhãn riêng. Extension không gọi API Cursor và không đọc dữ liệu nội bộ của app.
3. Trong **Model Routes**, bấm **+** hoặc **Add your first route**. Chọn model Cursor làm tham chiếu hoặc chọn route tùy chỉnh. Sửa alias gợi ý nếu cần, rồi chọn model/combo đích từ `/v1/models` của 9Router. Model trùng tên được đưa lên đầu; bạn cũng có thể nhập đích thủ công.
4. Chọn route → **Test Responses stream** để kiểm tra, rồi **Generate Codex configuration**. Trong sidebar Codex, mở **Codex Settings → Open config.toml**. Gộp hai khóa cấp cao nhất (`model`, `model_provider`) và bảng provider vào config người dùng. Các khóa cấp cao nhất nằm trước bảng TOML đầu tiên. Config này dùng chung với Codex CLI.
5. Nếu bật API-key auth, đặt `NINE_ROUTER_API_KEY` trong môi trường mà tiến trình Cursor có thể đọc, chẳng hạn trong **Environment Variables → User variables** trên Windows. SecretStorage của connector dùng cho catalog/probe; Codex chính thức đọc biến môi trường riêng. Thoát hẳn Cursor và mở lại.
6. Mở thread mới trong sidebar Codex, gửi một prompt ngắn, rồi kiểm tra model trong log Usage của 9Router. Tiếp theo thử yêu cầu Codex đọc một file để kiểm tra tool call. Đổi route bằng cách tạo lại config cho route được chọn.

Ví dụ danh sách cục bộ có thể dán vào **Edit My Cursor Models** (gồm các model và custom ID hiển thị đang bật trong ảnh Cursor Settings):

```text
Grok 4.7, Grok 4.6, Composer 2.5, Claude Opus 5.5, Gemini 4 Neon, GPT-6.2 Sol, GPT-6.2 Astra, GPT-5.6 Terra, Claude Sonnet 5.5, Muse Wonder, 5.6-terra-combo, review-combo, cn/claude-sonnet-5-5, team/openai/gpt-review, cn/claude-opus-5-5
```

Giữ nguyên các ID có `/` khi nhập. Extension chỉ gợi ý chúng khi cả ID trùng với catalog 9Router; bạn vẫn có thể chọn một đích khác. Trạng thái bật trong Cursor không xác nhận model đó có trên 9Router.

Danh sách model đích được lưu cục bộ 30 phút và dùng lại khi thêm hoặc sửa route, kể cả sau khi mở lại Cursor. Nếu vừa đổi model/combo trên 9Router, chọn **Connection → Refresh 9Router Models**. Đổi Base URL hoặc API key sẽ xóa cache cũ.

Mỗi model tham chiếu Cursor chỉ tạo được một route. Model đã có route sẽ ẩn khỏi danh sách **Add Model Route**, kể cả khi tên hiển thị và ID chỉ khác dấu phân cách. Để đổi đích, chọn route đó → **Edit route**; chọn **Remove saved route** để xóa và đưa model trở lại danh sách.

Gateway khác: dùng **Generate Codex Gateway Configuration** hoặc **Test Gateway Streaming**. Tính tương thích với Chat Completions không đảm bảo Codex chạy được; Codex cần Responses API với SSE và tool calls.

## Nếu cần custom model trong picker native

Tạo alias trong Dashboard 9Router hoặc đặt tên cho combo; nhập **chính xác** alias/combo hoặc model ID vào Cursor. Connector lưu mapping để chọn/test/tạo config, còn 9Router thực thi alias cho request native. Không map đè tên của model tích hợp như Grok/Composer.

Chạy **Cursor Codex Connector: Set Up Cursor Model Picker** để tạo hướng dẫn BYOK. Nếu muốn giữ cả hai loại picker, thử một **instance có thư mục dữ liệu riêng** cho BYOK:

```powershell
cursor --user-data-dir "$env:LOCALAPPDATA\Cursor-9Router" --new-window
```

Đăng nhập trong cửa sổ đó, bật OpenAI key + base URL override ở đó, và kiểm tra gateway log. Giữ cả hai toggle tắt trong instance dùng model native; đừng bật đồng bộ các cài đặt BYOK giữa hai instance. Endpoint cho picker phải tới được từ backend Cursor, và có thể cần adapter riêng cho request của Cursor. `127.0.0.1` dùng được cho Codex chạy trên cùng máy; đường BYOK qua Cursor không tới được loopback trên máy bạn.

OpenAI BYOK và base URL override không chia theo từng model; việc chọn Grok/Composer có thể bị reject trước khi request tới 9Router. Để khôi phục, tắt **Use OpenAI API Key** và **Override OpenAI Base URL**. 

## Build và test

```powershell
npm ci
npm test
npm run test:codex  # Cần codex trên PATH; chạy với config tạm và mock gateway
npm run package
```
