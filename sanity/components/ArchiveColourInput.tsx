import { Box, Flex } from "@sanity/ui";
import { set, type StringInputProps } from "sanity";

export function ArchiveColourInput(props: StringInputProps) {
  const colour = props.value && /^#[a-f\d]{6}$/i.test(props.value) ? props.value : "#000000";
  return (
    <Flex align="center" gap={2}>
      <input type="color" aria-label="选择归档色彩" value={colour} disabled={props.readOnly}
        onChange={event => props.onChange(set(event.currentTarget.value))} />
      <Box flex={1}>{props.renderDefault(props)}</Box>
    </Flex>
  );
}
