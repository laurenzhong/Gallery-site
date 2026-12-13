import { defineField } from "sanity";

export const libraryFields = [
  defineField({
    name: "rating", title: "星级", type: "number", fieldset: "classification",
    description: "仅供选片，留空表示未评级。",
    validation: rule => rule.integer().min(1).max(5),
    options: { list: [1, 2, 3, 4, 5].map(value => ({ value, title: "★".repeat(value) })) },
  }),
  defineField({
    name: "pickStatus", title: "选片标记", type: "string", fieldset: "classification",
    description: "仅供整理，淘汰不会隐藏或删除照片。",
    options: { layout: "radio", list: [
      { value: "pick", title: "精选" }, { value: "hold", title: "待定" }, { value: "reject", title: "淘汰" },
    ] },
  }),
];
