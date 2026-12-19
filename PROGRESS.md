Done: M0-M9 complete; added in-browser Tesseract.js OCR photo reader (web/ocr.js) + OCR-tolerant Lambda parser.
Next: Upload updated lambda/lambda_deploy.zip to Lambda and test real photo OCR (challan_02.png) on Amplify, then M10 video.
Risks: First OCR run downloads Tesseract English model (~4 MB) from CDN; slow on weak connections.
