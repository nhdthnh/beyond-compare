# SoiDiff

Ứng dụng desktop cho Windows để so sánh và gộp file, thư mục. Đây là một ứng dụng độc lập, có tên, giao diện và mã nguồn riêng, không liên quan tới Scooter Software hay Beyond Compare.

## Chức năng

| Chế độ | Làm được gì |
| --- | --- |
| Thư mục | So theo ngày và kích thước, từng byte, hoặc nội dung văn bản. Lọc tên, chép, xoá (vào Thùng rác), đổi tên, đồng bộ có xem trước, mở file zip/jar như thư mục (chỉ đọc) |
| Văn bản, mã nguồn | Sửa trực tiếp hai bên, chép từng đoạn, tô màu cú pháp, bỏ qua khoảng trắng / hoa thường / chú thích / regex, nhiều bảng mã, xuất HTML và bản vá |
| Word, PowerPoint, PDF, RTF, ODT | So phần chữ: `.docx .doc .rtf .odt .pptx .odp .pdf` |
| Bố cục trang | So hình ảnh từng trang. PDF dùng ngay; Word, Excel, PowerPoint cần Microsoft Office trên máy |
| Excel, CSV | Ghép dòng theo cột khoá, ghép cột theo tên, sai số cho số, so công thức: `.xlsx .xls .xlsm .xlsb .ods .csv .tsv` |
| Ảnh | Cạnh nhau, điểm khác biệt, chồng mờ, kéo rèm |
| Hex | So từng byte, kể cả file lớn |
| Gộp 3 bản | Văn bản hoặc cả thư mục, với bản gốc chung |
| MP3, EXE, DLL | So thẻ nhạc, thông tin phiên bản |

## Cài đặt

Chạy `SoiDiff-Setup-<phiên bản>.exe`, chọn cài cho riêng mình hoặc cho mọi người dùng, rồi chọn thư mục. Bộ cài tạo shortcut ở Desktop và Start Menu. Gỡ trong Settings > Apps. Bộ cài chưa có chữ ký số nên Windows SmartScreen có thể cảnh báo.

## Cập nhật

Khi mở, SoiDiff hỏi GitHub Releases của repo này xem có bản mới không. Ứng dụng chỉ tải và cài khi bạn đồng ý; có thể tắt ở cuối trang Bắt đầu. Bản portable chỉ báo và mở trang tải.

Phát hành bản mới (GitHub Actions tự test, đóng gói và đăng lên Releases):

```
npm version patch
git push --follow-tags
```

Repo phải để công khai thì ứng dụng mới tải được bản cập nhật.

## Chạy từ mã nguồn

```
npm install
npm start
```

- `npm test`: chạy test phần lõi
- `npm run dist`: tạo bộ cài và bản portable trong `release/`

## Phím tắt

`F8` / `Shift+F8` khác biệt kế / trước · `Alt+→` / `Alt+←` chép đoạn · `Ctrl+S` lưu · `Ctrl+F` tìm · `F5` nạp lại · `Ctrl+T` / `Ctrl+W` mở / đóng tab

## Dòng lệnh và Git

```
SoiDiff.exe <trái> <phải>
SoiDiff.exe <trái> <gốc> <phải> [kết quả]
```

Dùng với Git (thay đường dẫn cho đúng máy bạn):

```
git config --global diff.tool soidiff
git config --global difftool.soidiff.cmd '"C:/duong/dan/SoiDiff.exe" --wait "$LOCAL" "$REMOTE"'
git config --global merge.tool soidiff
git config --global mergetool.soidiff.cmd '"C:/duong/dan/SoiDiff.exe" --wait "$LOCAL" "$BASE" "$REMOTE" "$MERGED"'
```

## Chưa có

- Kết nối FTP, SFTP, S3, WebDAV, Subversion
- Sửa trực tiếp trong bảng và hex; lưu ngược vào Word, Excel, PDF
- Ghép hex khi có byte chèn thêm (hiện so theo vị trí)
- Đọc chữ trong `.ppt` đời cũ (vẫn so bố cục trang được); PDF scan chưa có OCR
- So registry đang chạy (file `.reg` so được như văn bản)
- Menu chuột phải trong Explorer, kịch bản tự động
