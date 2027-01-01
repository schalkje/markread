# Images

> 📍 **Navigation**: [Home](../../../README.md) → [Documentation](../../README.md) → [Markdown Features](../) → [Text Formatting](./) → Images

Images enhance documentation with visual content.

## Basic Image Syntax

```markdown
![Alt text](image-path.png)
```

## Image with Title

```markdown
![Alt text](image.png "Image title")
```

## Relative Image Paths

```markdown
![Logo](./images/logo.png)
![Icon](../assets/icon.svg)
![Screenshot](../../screenshots/main.png)
```

## Images on a Network Share

MarkRead loads an image from another computer in the network, such as `//server/share/image.png`, only when
you opened a file or folder on that computer by the same name (`server`). A drive letter for the share, or the
IP address of the computer, is another name. Without this rule a document from somebody else could make
Windows sign in to a computer of theirs. The place of the image then says that it was not loaded.

## Image Sizing

While standard Markdown doesn't support sizing, you can use HTML:

```html
<img src="image.png" alt="Alt text" width="200" height="100">
<img src="image.png" alt="Alt text" width="50%">
```

## Clickable Images

Combine images with links:

```markdown
[![Alt text](thumbnail.png)](full-size.png)
[![GitHub](icon.png)](https://github.com)
```

A link to an SVG file opens the drawing in its own tab. A link to another kind of image does not.

## Copy, Save or Open an Image

Hold the mouse over an image to see its buttons:

- **PNG** copies the image to the clipboard. An SVG gets a white background and its colours for a light screen, and of an animated GIF only one
  picture is copied.
- **Save** writes the original file. For an SVG you can also choose PNG as the file type.
- **Tab** opens the image in its own tab, where you can zoom and drag it.

Images smaller than 100 by 60 pixels, such as icons and badges, have no buttons, and neither has an image that
could not be found.

## Links in SVG Images

The links in an SVG file work as [links in a diagram](links.md) do: hold the mouse over one to see its address, and
click to follow it. A relative address starts at the folder of the SVG file. In the image's own tab, links open in a
new tab.

This works for SVG files on your computer of up to 5 MB and 10,000 shapes, not for an SVG from the web. A label that is written as HTML
in the SVG, as draw.io does, cannot be clicked itself, but the shape around it can. An SVG has
no links when their place is not certain, for example when it has shapes that move, styles that depend on its own
width or height, or no size of its own, or when the document turns or crops it. Scripts and anything the SVG would
load from elsewhere never run.

## Supported Formats

- **PNG** - Best for screenshots, icons
- **JPG/JPEG** - Best for photos
- **GIF** - Animations
- **SVG** - Vector graphics
- **WebP** - Modern format

## Best Practices

✅ Use descriptive alt text
✅ Optimize image sizes
✅ Use relative paths
✅ Include images in repository
✅ Consistent naming convention

❌ Don't use huge images
❌ Don't use absolute paths
❌ Don't skip alt text

## Example

```markdown
![MarkRead Main Window](../../images/screenshots/main-window.png "MarkRead in action")
```

## See Also

- [Links](links.md)
- [Diagrams](../diagrams/mermaid-overview.md)
